import { useState, type FormEvent } from "react";
import { BarChart3, Check, Lock, Plus, Trash2, Unlock, Vote, X } from "lucide-react";
import { EmptyState, ErrorBox, Modal, Spinner, timeAgo, useToast } from "@/components/ui";
import { errorMessage, rpc } from "@/lib/supabase";
import type { Poll, PollOption, PollVote } from "@/lib/types";
import { useTripContext } from "./TripLayout";

export function Polls() {
  const { trip, polls, pollOptions, pollVotes, me, members, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!trip) return null;

  async function act(key: string, fn: () => Promise<unknown>, msg?: string) {
    setBusy(key);
    try { await fn(); if (msg) toast(msg); await reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  }

  const open = polls.filter((p) => p.status === "open");
  const closed = polls.filter((p) => p.status === "closed");

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Polls</h2>
          <p className="text-sm text-slate-500">Can't decide? Let the group vote on dates, places, restaurants or activities.</p>
        </div>
        {me && <button className="btn-primary shrink-0 py-2 text-sm" onClick={() => setCreating(true)}><Plus size={15} /> New poll</button>}
      </div>

      {polls.length === 0 ? (
        <EmptyState icon={<Vote size={28} />} title="No polls yet" body={'Try "Which night for the fancy dinner?" or "Beach day or boat trip?"'} />
      ) : (
        <div className="space-y-4">
          {[...open, ...closed].map((p) => (
            <PollCard key={p.id} poll={p} options={pollOptions.filter((o) => o.poll_id === p.id)} votes={pollVotes.filter((v) => v.poll_id === p.id)}
              meId={me?.id} memberCount={members.length} canManage={!!me && (p.created_by_member === me.id || isOrganizer)}
              memberName={memberName} busy={busy} act={act} />
          ))}
        </div>
      )}

      {creating && <PollForm tripId={trip.id} onClose={() => setCreating(false)} onSaved={() => void reload()} />}
    </section>
  );
}

function PollCard({ poll, options, votes, meId, memberCount, canManage, memberName, busy, act }: {
  poll: Poll; options: PollOption[]; votes: PollVote[]; meId?: string; memberCount: number; canManage: boolean;
  memberName: (id: string) => string; busy: string | null; act: (key: string, fn: () => Promise<unknown>, msg?: string) => Promise<void>;
}) {
  const myVotes = new Set(votes.filter((v) => v.member_id === meId).map((v) => v.option_id));
  const voters = new Set(votes.map((v) => v.member_id));
  const counts = new Map(options.map((o) => [o.id, votes.filter((v) => v.option_id === o.id).length]));
  const max = Math.max(0, ...counts.values());
  const isOpen = poll.status === "open";
  const canVote = isOpen && !!meId;

  function choose(optionId: string) {
    if (!canVote) return;
    let next: string[];
    if (poll.allow_multiple) next = myVotes.has(optionId) ? [...myVotes].filter((x) => x !== optionId) : [...myVotes, optionId];
    else next = myVotes.has(optionId) ? [] : [optionId];
    void act(`p${poll.id}`, () => rpc("vote_poll", { p_poll: poll.id, p_option_ids: next }));
  }

  return (
    <div className={`card p-5 ${isOpen ? "" : "opacity-90"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-ink">{poll.question}</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {memberName(poll.created_by_member)} · {timeAgo(poll.created_at)} · {voters.size} of {memberCount} voted
            {poll.allow_multiple && " · pick as many as you like"}
          </p>
        </div>
        {!isOpen && <span className="chip shrink-0 bg-slate-100 text-slate-600"><Lock size={11} /> Closed</span>}
        {busy === `p${poll.id}` && <Spinner />}
      </div>

      <ul className="mt-3 space-y-2">
        {options.map((o) => {
          const n = counts.get(o.id) ?? 0;
          const pct = voters.size ? Math.round((n / voters.size) * 100) : 0;
          const winner = !isOpen && n > 0 && n === max;
          const names = votes.filter((v) => v.option_id === o.id).map((v) => memberName(v.member_id));
          return (
            <li key={o.id}>
              <button type="button" disabled={!canVote || busy === `p${poll.id}`} onClick={() => choose(o.id)}
                className={`relative w-full overflow-hidden rounded-xl p-3 text-left ring-1 transition ${myVotes.has(o.id) ? "ring-2 ring-brand" : "ring-slate-200"} ${canVote ? "hover:bg-slate-50" : ""}`}>
                <div className={`absolute inset-y-0 left-0 ${winner ? "bg-mint/25" : "bg-brand-50"} transition-all`} style={{ width: `${pct}%` }} />
                <div className="relative flex items-center gap-2">
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 ${poll.allow_multiple ? "rounded-md" : "rounded-full"} ${myVotes.has(o.id) ? "border-brand bg-brand text-white" : "border-slate-300 bg-white"}`}>
                    {myVotes.has(o.id) && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="flex-1 text-sm font-medium">{o.label}{winner && " 🏆"}</span>
                  <span className="text-sm font-bold text-slate-700">{n}</span>
                </div>
                {names.length > 0 && <div className="relative mt-1 pl-7 text-xs text-slate-500">{names.join(", ")}</div>}
              </button>
            </li>
          );
        })}
      </ul>

      {canManage && (
        <div className="mt-3 flex gap-3 border-t border-slate-100 pt-3 text-xs">
          <button type="button" className="flex items-center gap-1 font-semibold text-brand hover:underline" disabled={!!busy}
            onClick={() => act(`s${poll.id}`, () => rpc("set_poll_status", { p_poll: poll.id, p_status: isOpen ? "closed" : "open" }), isOpen ? "Poll closed" : "Poll reopened")}>
            {isOpen ? <><Lock size={12} /> Close poll</> : <><Unlock size={12} /> Reopen</>}
          </button>
          <button type="button" className="flex items-center gap-1 font-semibold text-slate-500 hover:text-red-600" disabled={!!busy}
            onClick={() => act(`d${poll.id}`, () => rpc("set_poll_status", { p_poll: poll.id, p_status: "deleted" }), "Poll deleted")}>
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}
    </div>
  );
}

function PollForm({ tripId, onClose, onSaved }: { tripId: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const opts = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim()) return setErr("Add a question.");
    if (opts.length < 2) return setErr("Add at least two choices.");
    setBusy(true); setErr(null);
    try {
      await rpc("create_poll", { p_trip: tripId, p_question: question, p_options: opts, p_allow_multiple: multi });
      toast("Poll created. Your group has been notified.");
      onSaved(); onClose();
    } catch (e2) { setErr(errorMessage(e2)); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title="New poll">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="poll-q">Question</label>
          <input id="poll-q" className="input" maxLength={200} autoFocus placeholder="Where should we eat Friday?" value={question} onChange={(e) => setQuestion(e.target.value)} />
        </div>
        <div>
          <div className="label flex items-center gap-1"><BarChart3 size={13} /> Choices</div>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <input className="input" maxLength={120} placeholder={`Choice ${i + 1}`} value={o} aria-label={`Choice ${i + 1}`}
                  onChange={(e) => setOptions((arr) => arr.map((x, j) => (j === i ? e.target.value : x)))} />
                {options.length > 2 && (
                  <button type="button" className="btn-ghost p-2" aria-label="Remove choice" onClick={() => setOptions((arr) => arr.filter((_, j) => j !== i))}><X size={15} /></button>
                )}
              </div>
            ))}
          </div>
          {options.length < 12 && (
            <button type="button" className="btn-ghost mt-2 px-2 py-1 text-xs" onClick={() => setOptions((arr) => [...arr, ""])}><Plus size={13} /> Add choice</button>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Let people pick more than one
        </label>
        {err && <ErrorBox message={err} />}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy && <Spinner />} Create poll</button>
        </div>
      </form>
    </Modal>
  );
}
