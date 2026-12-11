import { useMemo, useState, type FormEvent } from "react";
import { Backpack, Check, Hand, Plus, Trash2 } from "lucide-react";
import { EmptyState, Spinner, useToast } from "@/components/ui";
import { errorMessage, rpc } from "@/lib/supabase";
import type { PackingCategory, PackingItem } from "@/lib/types";
import { useTripContext } from "./TripLayout";

export const PACKING_CATEGORIES: { id: PackingCategory; label: string; emoji: string }[] = [
  { id: "documents", label: "Documents", emoji: "🛂" },
  { id: "clothes", label: "Clothes", emoji: "👕" },
  { id: "toiletries", label: "Toiletries", emoji: "🧴" },
  { id: "tech", label: "Tech", emoji: "🔌" },
  { id: "gear", label: "Gear", emoji: "🏖️" },
  { id: "food", label: "Food & drinks", emoji: "🥤" },
  { id: "other", label: "Other", emoji: "📦" },
];

const SUGGESTIONS = ["Sunscreen", "Phone chargers", "Bluetooth speaker", "First aid kit", "Snacks for the drive", "Beach towels", "Passports / IDs", "Power bank"];

export function Packing() {
  const { trip, packing, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState<PackingCategory>("other");
  const [claim, setClaim] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "mine" | "unclaimed">("all");

  const shown = useMemo(() => packing.filter((p) =>
    filter === "all" ? true : filter === "mine" ? p.claimed_by_member === me?.id : !p.claimed_by_member), [packing, filter, me?.id]);
  if (!trip) return null;
  const packedCount = packing.filter((p) => p.packed).length;
  const unclaimed = packing.filter((p) => !p.claimed_by_member).length;

  async function act(key: string, fn: () => Promise<unknown>, msg?: string) {
    setBusy(key);
    try { await fn(); if (msg) toast(msg); await reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  }

  async function add(e: FormEvent, text = label) {
    e.preventDefault();
    if (!text.trim()) return;
    await act("add", () => rpc("add_packing_item", { p_trip: trip!.id, p_label: text, p_category: category, p_claim: claim }));
    setLabel("");
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Packing list</h2>
          <p className="text-sm text-slate-500">Add what the group needs and tap "I'll bring it" so nothing gets packed twice, or forgotten.</p>
        </div>
        {packing.length > 0 && (
          <div className="w-full max-w-[220px]">
            <div className="flex justify-between text-xs font-semibold text-slate-600"><span>{packedCount} of {packing.length} packed</span>{unclaimed > 0 && <span className="text-amber-600">{unclaimed} unclaimed</span>}</div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-mint transition-all" style={{ width: `${(packedCount / packing.length) * 100}%` }} /></div>
          </div>
        )}
      </div>

      {me && (
        <form onSubmit={add} className="card mb-4 flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
          <input className="input flex-1" maxLength={120} placeholder="Add an item, e.g. sunscreen" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Item" />
          <select className="input sm:w-40" value={category} onChange={(e) => setCategory(e.target.value as PackingCategory)} aria-label="Category">
            {PACKING_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.label}</option>)}
          </select>
          <label className="flex items-center gap-1.5 whitespace-nowrap text-sm text-slate-600">
            <input type="checkbox" checked={claim} onChange={(e) => setClaim(e.target.checked)} /> I'll bring it
          </label>
          <button className="btn-primary py-2" disabled={busy === "add" || !label.trim()}>{busy === "add" ? <Spinner /> : <Plus size={15} />} Add</button>
        </form>
      )}

      {packing.length === 0 ? (
        <>
          <EmptyState icon={<Backpack size={28} />} title="Nothing on the list yet" body="Start with the shared stuff: speaker, sunscreen, chargers, snacks." />
          {me && (
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip bg-white px-3 py-1.5 text-xs text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                  onClick={(e) => void add(e as unknown as FormEvent, s)}><Plus size={11} /> {s}</button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mb-3 flex gap-2">
            {(["all", "mine", "unclaimed"] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)}
                className={`chip px-3 py-1.5 text-xs ${filter === f ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
                {f === "all" ? "Everything" : f === "mine" ? "I'm bringing" : "Nobody yet"}
              </button>
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {PACKING_CATEGORIES.map((c) => {
              const items = shown.filter((p) => p.category === c.id);
              if (!items.length) return null;
              return (
                <div key={c.id} className="card p-4">
                  <h3 className="mb-2 font-bold">{c.emoji} {c.label}</h3>
                  <ul className="divide-y divide-slate-100">
                    {items.map((p) => <PackingRow key={p.id} p={p} meId={me?.id} isOrganizer={isOrganizer} memberName={memberName} busy={busy} act={act} />)}
                  </ul>
                </div>
              );
            })}
          </div>
          {shown.length === 0 && <p className="text-sm text-slate-500">Nothing here.</p>}
        </>
      )}
    </section>
  );
}

function PackingRow({ p, meId, isOrganizer, memberName, busy, act }: {
  p: PackingItem; meId?: string; isOrganizer: boolean; memberName: (id: string) => string; busy: string | null;
  act: (key: string, fn: () => Promise<unknown>, msg?: string) => Promise<void>;
}) {
  const mine = !!meId && p.claimed_by_member === meId;
  const canTick = !!meId && (!p.claimed_by_member || mine || isOrganizer);
  const canDelete = !!meId && (p.created_by_member === meId || isOrganizer);
  return (
    <li className="flex items-center gap-3 py-2">
      <button type="button" disabled={!canTick || busy === p.id} aria-label={p.packed ? "Mark not packed" : "Mark packed"}
        onClick={() => act(p.id, () => rpc("set_packing_packed", { p_item: p.id, p_packed: !p.packed }))}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition ${p.packed ? "border-mint bg-mint text-white" : "border-slate-300 bg-white"} ${canTick ? "" : "opacity-50"}`}>
        {p.packed && <Check size={14} strokeWidth={3} />}
      </button>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-sm font-medium ${p.packed ? "text-slate-400 line-through" : "text-ink"}`}>{p.label}</div>
        <div className="text-xs text-slate-500">{p.claimed_by_member ? (mine ? "You're bringing this" : `${memberName(p.claimed_by_member)} is bringing this`) : <span className="text-amber-600">Nobody yet</span>}</div>
      </div>
      {meId && !p.claimed_by_member && (
        <button type="button" className="btn-secondary px-2.5 py-1 text-xs" disabled={busy === p.id}
          onClick={() => act(p.id, () => rpc("claim_packing_item", { p_item: p.id, p_claim: true }), "You're bringing it")}><Hand size={12} /> I'll bring it</button>
      )}
      {(mine || (isOrganizer && p.claimed_by_member)) && (
        <button type="button" className="btn-ghost px-2 py-1 text-xs" disabled={busy === p.id}
          onClick={() => act(p.id, () => rpc("claim_packing_item", { p_item: p.id, p_claim: false }))}>Let go</button>
      )}
      {canDelete && (
        <button type="button" className="btn-ghost p-1.5 hover:text-red-600" aria-label="Delete item" disabled={busy === p.id}
          onClick={() => act(p.id, () => rpc("delete_packing_item", { p_item: p.id }))}><Trash2 size={13} /></button>
      )}
    </li>
  );
}
