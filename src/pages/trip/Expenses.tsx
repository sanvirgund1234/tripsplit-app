import { useEffect, useMemo, useState } from "react";
import { Camera, ChevronDown, Download, HandCoins, MessageCircle, Pencil, Plus, Receipt, Search, Send, Trash2 } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import ExpenseForm from "@/components/ExpenseForm";
import PaymentDialog, { type PaymentDialogState } from "@/components/PaymentDialogs";
import { errorMessage, rpc } from "@/lib/supabase";
import { receiptUrl } from "@/lib/receipts";
import { csvFilename, download, expensesCsv } from "@/lib/exporters";
import type { Expense } from "@/lib/types";
import { Avatar, EmptyState, formatDate, Modal, PageHeader, Spinner, timeAgo, useToast } from "@/components/ui";
import { useTripContext } from "./TripLayout";
import { categoryLabel } from "./Dashboard";

export default function Expenses() {
  const t = useTripContext();
  const { trip, me, members, expenses, deletedExpenses, payments, memberName, isOrganizer } = t;
  const toast = useToast();
  const [editing, setEditing] = useState<Expense | null>(null);
  const [adding, setAdding] = useState(false);
  const [payDialog, setPayDialog] = useState<PaymentDialogState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [person, setPerson] = useState("all");
  const [showDeleted, setShowDeleted] = useState(false);

  const list = useMemo(() => (showDeleted ? deletedExpenses : expenses).filter((e) =>
    (cat === "all" || e.category === cat) &&
    (person === "all" || e.payers.some((p) => p.member_id === person) || e.participants.some((p) => p.member_id === person)) &&
    (!q || e.description.toLowerCase().includes(q.toLowerCase()) || (e.notes ?? "").toLowerCase().includes(q.toLowerCase()))
  ), [expenses, deletedExpenses, showDeleted, cat, person, q]);

  if (!trip) return null;
  const canWrite = trip.status === "active" && !!me;
  const total = list.reduce((a, e) => a + e.amount_cents, 0);

  const doDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try { await rpc("delete_expense", { p_expense: confirmDelete.id }); toast("Expense deleted"); setConfirmDelete(null); void t.reload(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setDeleting(false); }
  };

  /** Verified payments a participant made toward this specific expense. */
  const paidToward = (e: Expense, memberId: string) =>
    payments.filter((p) => p.expense_id === e.id && p.from_member_id === memberId && p.status === "succeeded").reduce((a, p) => a + p.amount_cents, 0);

  return (
    <div>
      <PageHeader title="Expenses" subtitle={`${list.length} shown · ${formatMoney(total, trip.currency)}`}
        actions={<>
          {expenses.length > 0 && <button className="btn-secondary" title="Download a spreadsheet of every expense" onClick={() => download(csvFilename(trip), expensesCsv(trip, expenses, memberName, categoryLabel), "text/csv;charset=utf-8")}><Download size={16} /> Export</button>}
          {canWrite && <button className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} /> Add expense</button>}
        </>} />

      <div className="card mb-5 grid gap-3 p-4 sm:grid-cols-4">
        <div className="relative sm:col-span-2">
          <Search size={16} className="absolute left-3 top-3 text-slate-400" />
          <input className="input pl-9" placeholder="Search expenses" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <select className="input" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
          <option value="all">Everyone</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
        </select>
      </div>

      {list.length === 0 ? (
        <EmptyState icon={<Receipt />} title={showDeleted ? "No deleted expenses" : "No expenses found"} body={showDeleted ? undefined : "Add an expense or change the filters."} />
      ) : (
        <div className="card divide-y divide-slate-100 overflow-hidden">
          {list.map((e) => {
            const isOpen = open === e.id;
            const canModify = canWrite && !e.deleted_at && (e.created_by === me?.user_id || isOrganizer);
            const myShare = me ? e.participants.find((p) => p.member_id === me.id)?.share_cents ?? 0 : 0;
            const iPaid = me ? e.payers.find((p) => p.member_id === me.id)?.amount_cents ?? 0 : 0;
            const nonPayerShares = e.participants.filter((p) => !e.payers.some((x) => x.member_id === p.member_id) && p.share_cents > 0);
            const settledCount = nonPayerShares.filter((p) => paidToward(e, p.member_id) >= p.share_cents).length;
            return (
              <div key={e.id}>
                <button className="flex w-full items-center gap-4 p-4 text-left hover:bg-slate-50" onClick={() => setOpen(isOpen ? null : e.id)}>
                  <div className="hidden h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-brand-50 text-brand sm:flex">
                    <span className="text-[10px] font-bold uppercase">{formatDate(e.expense_date, { month: "short" })}</span>
                    <span className="font-display text-base font-extrabold leading-none">{formatDate(e.expense_date, { day: "numeric" })}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={`truncate font-semibold ${e.deleted_at ? "line-through text-slate-400" : ""}`}>{e.description}{e.receipt_path && <Camera size={13} className="ml-1.5 inline text-slate-400" aria-label="Has receipt" />}{(() => { const n = t.comments.filter((c) => c.expense_id === e.id).length; return n ? <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs font-normal text-slate-400"><MessageCircle size={12} />{n}</span> : null; })()}</div>
                    <div className="truncate text-xs text-slate-500">
                      <span className="sm:hidden">{formatDate(e.expense_date)} · </span>{e.original_currency && e.original_amount_cents ? `${formatMoney(e.original_amount_cents, e.original_currency)} · ` : ""}{categoryLabel(e.category)} · {e.payers.map((p) => memberName(p.member_id)).join(" & ")} paid
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-display font-extrabold">{formatMoney(e.amount_cents, trip.currency)}</div>
                    {me && (myShare > 0 || iPaid > 0) && (
                      <div className={`text-xs font-semibold ${iPaid - myShare >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                        {iPaid - myShare >= 0 ? `you lent ${formatMoney(iPaid - myShare, trip.currency)}` : `your share ${formatMoney(myShare, trip.currency)}`}
                      </div>
                    )}
                  </div>
                  <ChevronDown size={18} className={`shrink-0 text-slate-400 transition ${isOpen ? "rotate-180" : ""}`} />
                </button>
                {isOpen && (
                  <div className="fade-in border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:px-6">
                    <div className="grid gap-5 sm:grid-cols-2">
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Paid by</h4>
                        <ul className="mt-2 space-y-1.5">
                          {e.payers.map((p) => (
                            <li key={p.member_id} className="flex items-center gap-2 text-sm"><Avatar name={memberName(p.member_id)} size={24} /> <span className="flex-1">{memberName(p.member_id)}</span> <b>{formatMoney(p.amount_cents, trip.currency)}</b></li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                          Owed ({e.split_type === "exact" ? "custom" : e.split_type}) {nonPayerShares.length > 0 && <span className="ml-1 normal-case text-slate-400">· {settledCount}/{nonPayerShares.length} paid back</span>}
                        </h4>
                        <ul className="mt-2 space-y-1.5">
                          {e.participants.map((p) => {
                            const isPayer = e.payers.some((x) => x.member_id === p.member_id);
                            const back = paidToward(e, p.member_id);
                            return (
                              <li key={p.member_id} className="flex items-center gap-2 text-sm">
                                <Avatar name={memberName(p.member_id)} size={24} />
                                <span className="flex-1">{memberName(p.member_id)}{p.percent != null && <span className="text-slate-400"> · {Number(p.percent)}%</span>}</span>
                                {!isPayer && p.share_cents > 0 && (back >= p.share_cents
                                  ? <span className="chip bg-mint-50 text-emerald-700">Paid</span>
                                  : back > 0 ? <span className="chip bg-amber-50 text-amber-700">Partly paid</span> : <span className="chip bg-slate-100 text-slate-600">Unpaid</span>)}
                                <b>{formatMoney(p.share_cents, trip.currency)}</b>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>
                    {e.notes && <p className="mt-4 rounded-xl bg-white p-3 text-sm text-slate-600">{e.notes}</p>}
                    {e.original_currency && e.original_amount_cents && (
                      <p className="mt-4 rounded-xl bg-white p-3 text-sm text-slate-600">
                        💱 Paid {formatMoney(e.original_amount_cents, e.original_currency)} at 1 {e.original_currency} = {Number(e.fx_rate)} {trip.currency}
                        {e.fx_source && <span className="text-slate-400"> · {e.fx_source}</span>}
                      </p>
                    )}
                    {e.receipt_path && <ReceiptThumb path={e.receipt_path} />}
                    <Comments expenseId={e.id} canWrite={canWrite && !e.deleted_at} />
                    <p className="mt-3 text-xs text-slate-400">
                      Added by {members.find((m) => m.user_id === e.created_by)?.display_name ?? "a member"} · {formatDate(e.created_at)}
                      {e.updated_by && ` · edited ${formatDate(e.updated_at)}`}{e.deleted_at && ` · deleted ${formatDate(e.deleted_at)}`}
                    </p>
                    {canWrite && !e.deleted_at && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        {me && myShare > 0 && iPaid === 0 && (
                          <button className="btn-primary py-2" onClick={() => setPayDialog({ mode: "paid", otherMemberId: e.payers[0]?.member_id, amountCents: Math.max(myShare - paidToward(e, me.id), 0) || myShare, expenseId: e.id, expenseLabel: e.description })}>
                            <HandCoins size={15} /> Pay my share
                          </button>
                        )}
                        {me && iPaid > 0 && nonPayerShares.length > 0 && (
                          <button className="btn-secondary py-2" onClick={() => {
                            const first = nonPayerShares.find((p) => paidToward(e, p.member_id) < p.share_cents);
                            setPayDialog({ mode: "request", otherMemberId: first?.member_id, amountCents: first ? first.share_cents - paidToward(e, first.member_id) : undefined, expenseId: e.id, expenseLabel: e.description });
                          }}><Send size={15} /> Request payment</button>
                        )}
                        {canModify && <button className="btn-secondary py-2" onClick={() => setEditing(e)}><Pencil size={15} /> Edit</button>}
                        {canModify && <button className="btn-danger py-2" onClick={() => setConfirmDelete(e)}><Trash2 size={15} /> Delete</button>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button className="btn-ghost mt-4 text-xs" onClick={() => setShowDeleted((s) => !s)}>
        {showDeleted ? "Back to active expenses" : `View deleted expense history (${deletedExpenses.length})`}
      </button>

      <ExpenseForm open={adding || !!editing} expense={editing} onClose={() => { setAdding(false); setEditing(null); }} trip={trip} members={members} me={me} onSaved={() => void t.reload()} />
      <PaymentDialog state={payDialog} onClose={() => setPayDialog(null)} trip={trip} members={members} me={me} onDone={() => void t.reload()} />
      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="Delete expense?">
        <p className="text-sm text-slate-600">“{confirmDelete?.description}” will be removed from everyone's balances. It stays in the deleted history for the record.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => setConfirmDelete(null)}>Cancel</button>
          <button className="btn bg-red-600 text-white hover:bg-red-700" disabled={deleting} onClick={() => void doDelete()}>{deleting && <Spinner />} Delete</button>
        </div>
      </Modal>
    </div>
  );
}

function ReceiptThumb({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    receiptUrl(path).then((u) => live && setUrl(u)).catch((e) => live && setErr(errorMessage(e)));
    return () => { live = false; };
  }, [path]);
  return (
    <div className="mt-4">
      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Receipt</h4>
      {err ? <p className="mt-1 text-sm text-red-600">{err}</p> : !url ? <div className="mt-2"><Spinner /></div> : (
        <a href={url} target="_blank" rel="noreferrer" className="mt-2 inline-block">
          <img src={url} alt="Receipt" className="max-h-48 rounded-xl ring-1 ring-slate-200 hover:ring-brand" />
          <span className="mt-1 block text-xs text-brand">Open full size</span>
        </a>
      )}
    </div>
  );
}

function Comments({ expenseId, canWrite }: { expenseId: string; canWrite: boolean }) {
  const { comments, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = comments.filter((c) => c.expense_id === expenseId);

  async function send(ev: React.FormEvent) {
    ev.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { await rpc("add_expense_comment", { p_expense: expenseId, p_body: text }); setText(""); await reload(); }
    catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    try { await rpc("delete_expense_comment", { p_comment: id }); await reload(); } catch (err) { toast(errorMessage(err), "error"); }
  }

  if (!list.length && !canWrite) return null;
  return (
    <div className="mt-4">
      <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><MessageCircle size={13} /> Comments{list.length ? ` (${list.length})` : ""}</h4>
      {list.length > 0 && (
        <ul className="mt-2 space-y-2">
          {list.map((c) => (
            <li key={c.id} className="flex items-start gap-2">
              <Avatar name={memberName(c.member_id)} size={26} />
              <div className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2 text-xs"><b>{memberName(c.member_id)}</b><span className="text-slate-400">{timeAgo(c.created_at)}</span></div>
                <p className="whitespace-pre-wrap break-words text-slate-700">{c.body}</p>
              </div>
              {(c.member_id === me?.id || isOrganizer) && <button onClick={() => void remove(c.id)} className="mt-2 text-slate-300 hover:text-red-500" aria-label="Delete comment"><Trash2 size={13} /></button>}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <form onSubmit={send} className="mt-2 flex gap-2">
          <input className="input py-2 text-sm" maxLength={1000} value={text} onChange={(ev) => setText(ev.target.value)} placeholder="Ask a question or add context" />
          <button className="btn-secondary py-2 text-sm" disabled={busy || !text.trim()}>{busy ? <Spinner /> : "Post"}</button>
        </form>
      )}
    </div>
  );
}
