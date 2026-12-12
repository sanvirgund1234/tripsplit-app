import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Copy, History, Link2, PartyPopper, Plus, Receipt, Share2 } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import ExpenseForm from "@/components/ExpenseForm";
import { Avatar, EmptyState, formatDate, Modal, Notice, Stat, timeAgo, useToast } from "@/components/ui";
import { WeatherCard } from "@/components/WeatherCard";
import { QrCode } from "@/components/QrCode";
import { QrCode as QrCodeIcon } from "lucide-react";
import { useTripContext } from "./TripLayout";
import { CountdownBanner } from "./Itinerary";

export const categoryLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? "Other";

export function describeActivity(action: string, d: Record<string, unknown>, currency: string): string {
  const amt = typeof d.amount_cents === "number" ? ` (${formatMoney(d.amount_cents, currency)})` : "";
  const map: Record<string, string> = {
    "trip.created": `Trip created`,
    "trip.updated": "Trip details updated",
    "trip.code_regenerated": "Invite code changed",
    "trip.archived": "Trip archived",
    "trip.unarchived": "Trip restored",
    "expense.created": `Expense added: ${d.description ?? ""}${amt}`,
    "expense.updated": `Expense edited: ${d.description ?? ""}${amt}`,
    "expense.deleted": `Expense deleted: ${d.description ?? ""}${amt}`,
    "member.added": `${d.name ?? "Someone"} was added`,
    "member.joined": `${d.name ?? "Someone"} joined`,
    "member.joined_via_link": `${d.name ?? "Someone"} joined with an invite link`,
    "member.join_requested": `${d.name ?? "Someone"} asked to join`,
    "member.approved": `${d.name ?? "Someone"} was approved`,
    "member.rejected": `${d.name ?? "Someone"}'s request was declined`,
    "member.removed": `${d.name ?? "Someone"} was removed`,
    "member.renamed": `${d.from ?? "Someone"} is now ${d.to ?? ""}`,
    "member.role_changed": `A member is now ${d.role === "organizer" ? "an organizer" : "a member"}`,
    "invitation.created": "A new invite link was created",
    "payment.recorded": `A payment was recorded${amt}`,
    "payment.verified": `Payment confirmed${amt}`,
    "payment_request.created": `Payment requested${amt}`,
    "stay.shared": `Shared a place to stay${d.name ? `: ${d.name}` : ""}`,
    "stay.booked": `Marked as booked${d.name ? `: ${d.name}` : ""}`,
    "stay.idea": `Unmarked booked${d.name ? `: ${d.name}` : ""}`,
    "stay.removed": `Removed a place to stay${d.name ? `: ${d.name}` : ""}`,
    "itinerary.added": `Added to the itinerary${d.title ? `: ${d.title}` : ""}`,
    "poll.created": `Started a poll${d.question ? `: ${d.question}` : ""}`,
    "poll.closed": `Closed a poll${d.question ? `: ${d.question}` : ""}`,
    "receipt.added": `Added a receipt photo${d.description ? ` to ${d.description}` : ""}`,
    "receipt.removed": `Removed a receipt photo${d.description ? ` from ${d.description}` : ""}`,
    "note.added": `Added a trip note${d.title ? `: ${d.title}` : ""}`,
    "budget.updated": d.budget_cents ? "Updated the trip budget" : "Removed the trip budget",
    "admin.trip_approved": "Trip approved",
    "admin.trip_rejected": "Trip not approved",
  };
  return map[action] ?? action;
}

export default function Dashboard() {
  const t = useTripContext();
  const { trip, me, members, expenses, debts, balances, memberName, activity, itinerary, polls, pollVotes, packing, pins, photos } = t;
  const toast = useToast();
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [showQr, setShowQr] = useState(false);
  if (!trip) return null;

  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const myBalance = me ? balances.get(me.id) ?? 0 : 0;
  const myShare = me ? expenses.reduce((a, e) => a + (e.participants.find((p) => p.member_id === me.id)?.share_cents ?? 0), 0) : 0;
  const canEdit = trip.status === "active" && !!me;
  const joinUrl = `${window.location.origin}${import.meta.env.BASE_URL}join/${trip.invite_code}`;

  const copy = async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); toast(`${label} copied`); } catch { toast("Couldn't copy. Select and copy it manually.", "error"); }
  };
  const share = async () => {
    const text = `Join "${trip.name}" on TripSplit with code ${trip.invite_code}`;
    if (navigator.share) { try { await navigator.share({ title: trip.name, text, url: joinUrl }); } catch { /* cancelled */ } }
    else void copy(`${text}: ${joinUrl}`, "Invite");
  };

  return (
    <div className="space-y-8">
      {params.get("created") && trip.status === "active" && (
        <Notice tone="success"><PartyPopper size={15} className="mr-1 inline" /> Your trip is ready! Share the code <b>{trip.invite_code}</b> with your group so they can join.</Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <CountdownBanner trip={trip} />
        <div className="card flex flex-col justify-center gap-1.5 p-4 text-sm">
          {(() => {
            const openPolls = polls.filter((p) => p.status === "open" && !pollVotes.some((v) => v.poll_id === p.id && v.member_id === me?.id)).length;
            const unclaimed = packing.filter((p) => !p.claimed_by_member).length;
            const base = `/trips/${trip.id}/plan`;
            return (
              <>
                <Link to={base} className="flex items-center justify-between hover:text-brand"><span>🗓️ {itinerary.length ? `${itinerary.length} plans in the itinerary` : "Start the itinerary"}</span><ArrowRight size={14} /></Link>
                <Link to={`${base}?section=polls`} className="flex items-center justify-between hover:text-brand"><span>🗳️ {openPolls ? `${openPolls} ${openPolls === 1 ? "poll needs" : "polls need"} your vote` : polls.length ? "Polls: you're all caught up" : "Start a poll"}</span><ArrowRight size={14} /></Link>
                <Link to={`${base}?section=packing`} className="flex items-center justify-between hover:text-brand"><span>🎒 {packing.length ? (unclaimed ? `${unclaimed} packing ${unclaimed === 1 ? "item needs" : "items need"} someone` : "Everything on the packing list is claimed") : "Start the packing list"}</span><ArrowRight size={14} /></Link>
                <Link to={`${base}?section=map`} className="flex items-center justify-between hover:text-brand"><span>📍 {pins.length ? `${pins.length} ${pins.length === 1 ? "place" : "places"} pinned on the map` : "Pin places on the trip map"}</span><ArrowRight size={14} /></Link>
                <Link to={`${base}?section=photos`} className="flex items-center justify-between hover:text-brand"><span>📸 {photos.length ? `${photos.length} ${photos.length === 1 ? "photo" : "photos"} in the album` : "Start the shared photo album"}</span><ArrowRight size={14} /></Link>
              </>
            );
          })()}
        </div>
      </div>

      {trip.status !== "archived" && <WeatherCard trip={trip} />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total spent" value={formatMoney(total, trip.currency)} hint={`${expenses.length} expense${expenses.length === 1 ? "" : "s"}`} />
        <Stat label="Your balance" tone={myBalance > 0 ? "green" : myBalance < 0 ? "red" : undefined}
          value={myBalance === 0 ? "Settled" : formatMoney(Math.abs(myBalance), trip.currency)}
          hint={myBalance > 0 ? "The group owes you" : myBalance < 0 ? "You owe the group" : "Nothing owed either way"} />
        <Stat label="Your share" value={formatMoney(myShare, trip.currency)} hint="Your part of all expenses" />
        <Stat label="Budget" tone="blue"
          value={trip.budget_cents ? `${Math.round((total / trip.budget_cents) * 100)}%` : "—"}
          hint={trip.budget_cents ? `${formatMoney(total, trip.currency)} of ${formatMoney(trip.budget_cents, trip.currency)}` : "No budget set"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Who owes whom</h2>
              <Link to="payments" className="text-sm font-semibold text-brand">Payments <ArrowRight size={14} className="inline" /></Link>
            </div>
            {debts.length === 0 ? (
              <p className="mt-4 rounded-xl bg-mint-50 p-4 text-sm font-medium text-emerald-700">Everyone is settled up. 🎉</p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {debts.map((d) => (
                  <li key={d.from + d.to} className="flex items-center gap-3 py-3">
                    <Avatar name={memberName(d.from)} size={32} />
                    <div className="flex-1 text-sm">
                      <b className={d.from === me?.id ? "text-rose-600" : ""}>{d.from === me?.id ? "You" : memberName(d.from)}</b>
                      <span className="text-slate-500"> owe{d.from === me?.id ? "" : "s"} </span>
                      <b className={d.to === me?.id ? "text-emerald-600" : ""}>{d.to === me?.id ? "you" : memberName(d.to)}</b>
                    </div>
                    <span className="font-display font-extrabold">{formatMoney(d.amount_cents, trip.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Recent expenses</h2>
              {canEdit && <button className="btn-primary py-2" onClick={() => setAdding(true)}><Plus size={16} /> Add expense</button>}
            </div>
            {expenses.length === 0 ? (
              <div className="mt-4"><EmptyState icon={<Receipt />} title="No expenses yet" body="Add the first one: the hotel, dinner, gas…" /></div>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {expenses.slice(0, 6).map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-3">
                    <div className="flex-1">
                      <div className="text-sm font-semibold">{e.description}</div>
                      <div className="text-xs text-slate-500">{formatDate(e.expense_date)} · {categoryLabel(e.category)} · paid by {e.payers.map((p) => memberName(p.member_id)).join(", ")}</div>
                    </div>
                    <span className="font-semibold">{formatMoney(e.amount_cents, trip.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
            {expenses.length > 6 && <Link to="expenses" className="mt-3 inline-block text-sm font-semibold text-brand">See all {expenses.length} expenses</Link>}
          </section>
        </div>

        <div className="space-y-6">
          {trip.status === "active" && (
            <section className="card p-5 sm:p-6">
              <h2 className="text-lg font-bold">Invite your group</h2>
              <p className="mt-1 text-sm text-slate-500">{trip.require_approval ? "People who use the code must be approved by an organizer." : "Anyone with the code can join right away."}</p>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-brand-50 px-5 py-4">
                <span className="font-display text-3xl font-extrabold tracking-[0.3em] text-brand">{trip.invite_code}</span>
                <button className="btn-ghost px-2.5" onClick={() => void copy(trip.invite_code, "Code")} aria-label="Copy code"><Copy size={18} /></button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn-secondary" onClick={() => void share()}><Share2 size={16} /> Share</button>
                <button className="btn-secondary" onClick={() => void copy(joinUrl, "Link")}><Link2 size={16} /> Copy link</button>
                <button className="btn-secondary" onClick={() => setShowQr(true)}><QrCodeIcon size={16} /> QR code</button>
              </div>
              {t.isOrganizer && <Link to="members" className="mt-3 block text-center text-xs font-semibold text-brand">Manage members & secure invite links</Link>}
            </section>
          )}

          <section className="card p-5 sm:p-6">
            <h2 className="text-lg font-bold">Members</h2>
            <ul className="mt-3 space-y-2.5">
              {members.map((m) => {
                const b = balances.get(m.id) ?? 0;
                return (
                  <li key={m.id} className="flex items-center gap-3">
                    <Avatar name={m.display_name} size={30} />
                    <span className="flex-1 truncate text-sm font-medium">{m.display_name}{m.id === me?.id && <span className="text-slate-400"> (you)</span>}</span>
                    <span className={`text-sm font-semibold ${b > 0 ? "text-emerald-600" : b < 0 ? "text-rose-600" : "text-slate-400"}`}>
                      {b === 0 ? "settled" : `${b > 0 ? "+" : "−"}${formatMoney(Math.abs(b), trip.currency)}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-lg font-bold"><History size={18} /> Activity</h2>
            <ul className="mt-3 space-y-3">
              {activity.slice(0, 10).map((a) => (
                <li key={a.id} className="text-sm">
                  <div className="text-slate-700">{describeActivity(a.action, a.details, trip.currency)}</div>
                  <div className="text-xs text-slate-400">{timeAgo(a.created_at)}</div>
                </li>
              ))}
              {activity.length === 0 && <li className="text-sm text-slate-500">No activity yet.</li>}
            </ul>
          </section>
        </div>
      </div>

      <ExpenseForm open={adding} onClose={() => setAdding(false)} trip={trip} members={members} me={me} onSaved={() => void t.reload()} />
      <Modal open={showQr} onClose={() => setShowQr(false)} title="Scan to join">
        <div className="flex flex-col items-center gap-3 text-center">
          <QrCode value={joinUrl} />
          <div className="font-display text-2xl font-extrabold tracking-[0.3em] text-brand">{trip.invite_code}</div>
          <p className="text-sm text-slate-500">Friends point their phone camera here to open the join page for <b>{trip.name}</b>.{trip.require_approval ? " You'll approve them before they get in." : ""}</p>
        </div>
      </Modal>
    </div>
  );
}
