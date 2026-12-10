import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ImagePlus, Plus, X } from "lucide-react";
import { parseMoneyToCents } from "@shared/money.ts";
import { useAuth } from "@/lib/auth";
import { errorMessage, reportError, rpc, supabase } from "@/lib/supabase";
import { ErrorBox, PageHeader, Spinner, useToast } from "@/components/ui";

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "INR", "MXN", "JPY", "CHF", "AED", "SGD", "NZD"];

export default function CreateTrip() {
  const { ensureSession, refreshProfile, profile } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState("");
  const [destination, setDestination] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [organizer, setOrganizer] = useState(profile?.display_name ?? "");
  const [members, setMembers] = useState<string[]>([""]);
  const [currency, setCurrency] = useState("USD");
  const [budget, setBudget] = useState("");
  const [cover, setCover] = useState<File | null>(null);
  const [requireApproval, setRequireApproval] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (end && start && end < start) return setError("The end date can't be before the start date.");
    const budgetCents = budget.trim() ? parseMoneyToCents(budget) : null;
    if (budget.trim() && (!budgetCents || budgetCents <= 0)) return setError("Budget must be a valid amount.");
    const names = members.map((m) => m.trim()).filter(Boolean);
    const lower = names.map((n) => n.toLowerCase());
    if (new Set(lower).size !== lower.length || lower.includes(organizer.trim().toLowerCase())) {
      return setError("Each person needs a different name.");
    }
    setBusy(true);
    try {
      const user = await ensureSession();
      let coverUrl: string | null = null;
      if (cover) {
        if (cover.size > 5 * 1024 * 1024) throw new Error("Cover photo must be smaller than 5 MB.");
        const ext = cover.name.split(".").pop()?.toLowerCase() || "jpg";
        const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage.from("trip-covers").upload(path, cover, { contentType: cover.type });
        if (upErr) throw new Error(`Cover photo upload failed: ${upErr.message}`);
        coverUrl = supabase.storage.from("trip-covers").getPublicUrl(path).data.publicUrl;
      }
      const result = await rpc<{ trip_id: string; invite_code: string; status: string }>("create_trip", {
        p_name: name, p_destination: destination, p_start_date: start, p_end_date: end,
        p_organizer_name: organizer, p_member_names: names, p_currency: currency,
        p_budget_cents: budgetCents, p_cover_photo_url: coverUrl, p_require_approval: requireApproval,
      });
      await refreshProfile();
      toast(result.status === "pending_approval" ? "Trip submitted for approval" : `Trip created! Invite code ${result.invite_code}`);
      navigate(`/trips/${result.trip_id}?created=1`);
    } catch (err) {
      setError(errorMessage(err));
      reportError("create_trip", err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <PageHeader title="Create a trip" subtitle="Set it up once for the whole group. You'll get a 4-letter invite code." />
      <form onSubmit={submit} className="card space-y-6 p-5 sm:p-8">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="name">Trip name</label>
            <input id="name" className="input" required maxLength={80} placeholder="Miami Spring Break" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="dest">Destination</label>
            <input id="dest" className="input" required maxLength={120} placeholder="Miami, Florida" value={destination} onChange={(e) => setDestination(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="start">Start date</label>
            <input id="start" type="date" className="input" required value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="end">End date</label>
            <input id="end" type="date" className="input" required min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="organizer">Organizer (your name)</label>
          <input id="organizer" className="input" required maxLength={60} placeholder="Your name" value={organizer} onChange={(e) => setOrganizer(e.target.value)} />
        </div>

        <div>
          <span className="label">Group members</span>
          <p className="-mt-1 mb-2 text-xs text-slate-500">Add everyone now so you can log expenses for them right away. They'll claim their name when they join.</p>
          <div className="space-y-2">
            {members.map((m, i) => (
              <div key={i} className="flex gap-2">
                <input className="input" maxLength={60} placeholder={`Member ${i + 1}`} value={m}
                  onChange={(e) => setMembers((arr) => arr.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className="btn-ghost px-3" aria-label="Remove member"
                  onClick={() => setMembers((arr) => (arr.length === 1 ? [""] : arr.filter((_, j) => j !== i)))}><X size={16} /></button>
              </div>
            ))}
          </div>
          <button type="button" className="btn-ghost mt-2 text-brand" onClick={() => setMembers((a) => [...a, ""])}><Plus size={16} /> Add person</button>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="currency">Currency</label>
            <select id="currency" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="budget">Budget <span className="font-normal text-slate-400">(optional)</span></label>
            <input id="budget" className="input" inputMode="decimal" placeholder="2,000" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
        </div>

        <div>
          <span className="label">Cover photo <span className="font-normal text-slate-400">(optional)</span></span>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 hover:border-brand hover:bg-brand-50/40">
            <ImagePlus size={20} className="text-brand" />
            <span className="truncate">{cover ? cover.name : "Upload a JPG, PNG or WebP (max 5 MB)"}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
          </label>
        </div>

        <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-brand" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
          <span className="text-sm">
            <span className="font-semibold">Approve people before they join</span>
            <span className="block text-slate-500">Recommended. Anyone with the 4-letter code must be approved by an organizer before they can see the trip's expenses.</span>
          </span>
        </label>

        {error && <ErrorBox message={error} />}
        <button className="btn-primary w-full py-3 text-base" disabled={busy}>{busy && <Spinner />} Create trip</button>
      </form>
    </div>
  );
}
