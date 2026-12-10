import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Copy, Crown, Link2, LogOut, Pencil, RefreshCw, Trash2, UserPlus, X } from "lucide-react";
import { formatMoney, parseMoneyToCents } from "@shared/money.ts";
import { errorMessage, rpc, supabase } from "@/lib/supabase";
import type { Member } from "@/lib/types";
import { Avatar, ErrorBox, formatDate, Modal, PageHeader, Spinner, timeAgo, useToast } from "@/components/ui";
import { useTripContext } from "./TripLayout";

interface Invitation { id: string; expires_at: string; max_uses: number; uses: number; revoked_at: string | null; created_at: string }

export default function Members() {
  const t = useTripContext();
  const { trip, me, members, joinRequests, isOrganizer, balances, memberName } = t;
  const toast = useToast();
  const navigate = useNavigate();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [rename, setRename] = useState<Member | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [editOpen, setEditOpen] = useState(false);

  const loadInvites = async () => {
    if (!trip || !isOrganizer) return;
    const { data } = await supabase.from("invitations").select("id, expires_at, max_uses, uses, revoked_at, created_at").eq("trip_id", trip.id).order("created_at", { ascending: false });
    setInvitations((data as Invitation[]) ?? []);
  };
  useEffect(() => { void loadInvites(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [trip?.id, isOrganizer]);

  if (!trip) return null;
  const active = trip.status === "active";

  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try { await fn(); toast(success); await t.reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };

  const addMember = (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    void run("add", () => rpc("add_member", { p_trip: trip.id, p_name: newName }), `${newName.trim()} added`).then(() => setNewName(""));
  };

  const createLink = () => run("link", async () => {
    const token = await rpc<string>("create_invitation", { p_trip: trip.id, p_hours: 168, p_max_uses: 20 });
    setInviteLink(`${window.location.origin}${import.meta.env.BASE_URL}invite/${token}`);
    await loadInvites();
  }, "Secure invite link created");

  return (
    <div className="space-y-6">
      <PageHeader title="Members" subtitle={`${members.length} people in this trip`}
        actions={isOrganizer && <button className="btn-secondary" onClick={() => setEditOpen(true)}><Pencil size={16} /> Trip settings</button>} />

      {isOrganizer && joinRequests.length > 0 && (
        <section className="card border-brand-100 p-5 sm:p-6">
          <h2 className="text-lg font-bold">Waiting for approval</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {joinRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                <Avatar name={r.display_name} size={34} />
                <div className="flex-1 text-sm">
                  <div className="font-semibold">{r.display_name}</div>
                  <div className="text-xs text-slate-500">{r.claim_member_id ? `Says they are ${memberName(r.claim_member_id)}` : "New member"} · {timeAgo(r.created_at)}</div>
                </div>
                <button className="btn-green py-2" disabled={!!busy} onClick={() => void run(r.id, () => rpc("decide_join_request", { p_request: r.id, p_approve: true }), `${r.display_name} approved`)}>
                  {busy === r.id ? <Spinner /> : <Check size={16} />} Approve
                </button>
                <button className="btn-secondary py-2" disabled={!!busy} onClick={() => void run(r.id + "x", () => rpc("decide_join_request", { p_request: r.id, p_approve: false }), "Request declined")}>
                  <X size={16} /> Decline
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card divide-y divide-slate-100">
        {members.map((m) => {
          const b = balances.get(m.id) ?? 0;
          return (
            <div key={m.id} className="flex flex-wrap items-center gap-3 p-4">
              <Avatar name={m.display_name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  {m.display_name}{m.id === me?.id && <span className="text-sm font-normal text-slate-400">(you)</span>}
                  {m.role === "organizer" && <span className="chip bg-amber-50 text-amber-700"><Crown size={11} /> Organizer</span>}
                  {!m.user_id && <span className="chip bg-slate-100 text-slate-500">Hasn't joined yet</span>}
                </div>
                <div className={`text-sm ${b > 0 ? "text-emerald-600" : b < 0 ? "text-rose-600" : "text-slate-400"}`}>
                  {b > 0 ? `Is owed ${formatMoney(b, trip.currency)}` : b < 0 ? `Owes ${formatMoney(-b, trip.currency)}` : "Settled up"}
                </div>
              </div>
              {active && (isOrganizer || m.id === me?.id) && (
                <div className="flex flex-wrap gap-1">
                  <button className="btn-ghost px-2.5 py-2" title="Rename" onClick={() => { setRename(m); setRenameValue(m.display_name); }}><Pencil size={15} /></button>
                  {isOrganizer && m.user_id && m.id !== me?.id && (
                    <button className="btn-ghost px-2.5 py-2 text-xs" disabled={!!busy}
                      onClick={() => void run(m.id + "r", () => rpc("set_member_role", { p_member: m.id, p_role: m.role === "organizer" ? "member" : "organizer" }), "Role updated")}>
                      <Crown size={15} /> {m.role === "organizer" ? "Make member" : "Make organizer"}
                    </button>
                  )}
                  {isOrganizer && m.id !== me?.id && (
                    <button className="btn-ghost px-2.5 py-2 text-red-600" title="Remove" disabled={!!busy}
                      onClick={() => void run(m.id + "d", () => rpc("remove_member", { p_member: m.id }), `${m.display_name} removed`)}><Trash2 size={15} /></button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {isOrganizer && active && (
          <form onSubmit={addMember} className="flex gap-2 p-4">
            <input className="input" placeholder="Add someone by name" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn-primary" disabled={busy === "add" || !newName.trim()}>{busy === "add" ? <Spinner /> : <UserPlus size={16} />} Add</button>
          </form>
        )}
      </section>

      {isOrganizer && active && (
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Invite options</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl bg-slate-50 p-4">
              <div className="text-sm font-semibold">4-letter code: <span className="font-display text-lg tracking-[0.25em] text-brand">{trip.invite_code}</span></div>
              <p className="mt-1 text-xs text-slate-500">{trip.require_approval ? "People who use the code need your approval." : "Approval is OFF: anyone with the code joins instantly."}</p>
              <button className="btn-secondary mt-3 py-2" disabled={!!busy} onClick={() => void run("code", () => rpc("regenerate_invite_code", { p_trip: trip.id }), "New code created; the old one no longer works")}>
                <RefreshCw size={15} /> New code
              </button>
            </div>
            <div className="rounded-2xl bg-slate-50 p-4">
              <div className="text-sm font-semibold">Secure invite link</div>
              <p className="mt-1 text-xs text-slate-500">A private link that adds people without approval. Valid for 7 days or 20 uses. Only share it with people you trust.</p>
              <button className="btn-secondary mt-3 py-2" disabled={!!busy} onClick={() => void createLink()}>{busy === "link" ? <Spinner /> : <Link2 size={15} />} Create link</button>
            </div>
          </div>
          {inviteLink && (
            <div className="mt-4 rounded-2xl border border-brand-100 bg-brand-50 p-4">
              <p className="text-xs font-semibold text-brand-dark">Copy this link now. For security it's only shown once.</p>
              <div className="mt-2 flex gap-2">
                <input readOnly className="input font-mono text-xs" value={inviteLink} onFocus={(e) => e.target.select()} />
                <button className="btn-primary" onClick={() => void navigator.clipboard.writeText(inviteLink).then(() => toast("Link copied"))}><Copy size={15} /></button>
              </div>
            </div>
          )}
          {invitations.length > 0 && (
            <ul className="mt-4 divide-y divide-slate-100 text-sm">
              {invitations.map((i) => {
                const expired = new Date(i.expires_at) < new Date() || i.uses >= i.max_uses;
                return (
                  <li key={i.id} className="flex items-center gap-3 py-2">
                    <span className="flex-1 text-slate-600">Link created {formatDate(i.created_at)} · used {i.uses}/{i.max_uses}</span>
                    {i.revoked_at ? <span className="chip bg-slate-100 text-slate-500">Revoked</span>
                      : expired ? <span className="chip bg-slate-100 text-slate-500">Expired</span>
                        : <button className="text-xs font-semibold text-red-600" onClick={() => void run(i.id, () => rpc("revoke_invitation", { p_invitation: i.id }).then(loadInvites), "Link revoked")}>Revoke</button>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {me && active && (
        <button className="btn-ghost text-red-600" disabled={!!busy}
          onClick={() => void run("leave", () => rpc("remove_member", { p_member: me.id }), "You left the trip").then(() => navigate("/trips"))}>
          <LogOut size={16} /> Leave this trip
        </button>
      )}

      <Modal open={!!rename} onClose={() => setRename(null)} title="Rename member">
        <form onSubmit={(e) => { e.preventDefault(); if (rename) void run("rename", () => rpc("rename_member", { p_member: rename.id, p_name: renameValue }), "Name updated").then(() => setRename(null)); }} className="space-y-4">
          <input className="input" maxLength={60} required value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setRename(null)}>Cancel</button><button className="btn-primary">Save</button></div>
        </form>
      </Modal>
      {isOrganizer && <TripSettings open={editOpen} onClose={() => setEditOpen(false)} />}
    </div>
  );
}

function TripSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTripContext();
  const trip = t.trip!;
  const toast = useToast();
  const [name, setName] = useState(trip.name);
  const [destination, setDestination] = useState(trip.destination);
  const [start, setStart] = useState(trip.start_date);
  const [end, setEnd] = useState(trip.end_date);
  const [budget, setBudget] = useState(trip.budget_cents ? (trip.budget_cents / 100).toFixed(2) : "");
  const [requireApproval, setRequireApproval] = useState(trip.require_approval);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    const budgetCents = budget.trim() ? parseMoneyToCents(budget) : null;
    if (budget.trim() && !budgetCents) return setError("Budget must be a valid amount.");
    setBusy(true);
    try {
      await rpc("update_trip", { p_trip: trip.id, p_name: name, p_destination: destination, p_start_date: start, p_end_date: end,
        p_budget_cents: budgetCents, p_cover_photo_url: trip.cover_photo_url, p_require_approval: requireApproval });
      toast("Trip updated"); await t.reload(); onClose();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const archive = async (archived: boolean) => {
    try { await rpc("set_trip_archived", { p_trip: trip.id, p_archived: archived }); toast(archived ? "Trip archived" : "Trip restored"); await t.reload(); onClose(); }
    catch (err) { setError(errorMessage(err)); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Trip settings">
      <form onSubmit={save} className="space-y-4">
        <div><label className="label">Trip name</label><input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className="label">Destination</label><input className="input" required maxLength={120} value={destination} onChange={(e) => setDestination(e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Start</label><input type="date" className="input" required value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div><label className="label">End</label><input type="date" className="input" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></div>
        </div>
        <div><label className="label">Budget ({trip.currency})</label><input className="input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Optional" /></div>
        <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-3 text-sm">
          <input type="checkbox" className="mt-1 accent-brand" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
          <span><b>Approve people who join with the code</b><span className="block text-xs text-slate-500">If off, anyone who knows the 4-letter code can see this trip's expenses.</span></span>
        </label>
        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap justify-between gap-2">
          {trip.status === "archived"
            ? <button type="button" className="btn-secondary" onClick={() => void archive(false)}>Restore trip</button>
            : <button type="button" className="btn-ghost text-slate-500" onClick={() => void archive(true)}>Archive trip</button>}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={busy}>{busy && <Spinner />} Save</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
