import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Check, ShieldCheck, X } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { useAuth } from "@/lib/auth";
import { errorMessage, rpc, supabase } from "@/lib/supabase";
import type { Plan, Trip } from "@/lib/types";
import { ErrorBox, formatDate, Notice, PageHeader, PageLoader, Spinner, Stat, timeAgo, useToast } from "@/components/ui";

export function AdminLogin() {
  const { refreshProfile, isAdmin, user } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (user && isAdmin) return <Navigate to="/admin" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (err) { setError("Invalid email or password."); setBusy(false); return; }
    const { data: ok } = await supabase.rpc("is_admin");
    if (!ok) { await supabase.auth.signOut(); setError("This account doesn't have administrator access."); setBusy(false); return; }
    await refreshProfile();
    navigate("/admin");
  };

  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink text-white"><ShieldCheck /></div>
        <h1 className="mt-3 text-2xl font-extrabold">Administrator sign in</h1>
        <p className="mt-1 text-sm text-slate-500">Restricted area. Access is verified on the server.</p>
      </div>
      <form onSubmit={submit} className="card space-y-4 p-6">
        <div><label className="label" htmlFor="ae">Email</label><input id="ae" type="email" required className="input" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label className="label" htmlFor="ap">Password</label><input id="ap" type="password" required className="input" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {error && <ErrorBox message={error} />}
        <button className="btn bg-ink text-white hover:bg-slate-800 w-full py-3" disabled={busy}>{busy && <Spinner />} Sign in</button>
      </form>
    </div>
  );
}

type Tab = "overview" | "trips" | "users" | "plans" | "settings" | "errors" | "messages";
interface AdminUser { id: string; email: string | null; display_name: string | null; is_anonymous: boolean; created_at: string; suspended_at: string | null; trip_count: number; plan_id: string; is_admin: boolean }

export default function AdminDashboard() {
  const { user, isAdmin, loading } = useAuth();
  const [tab, setTab] = useState<Tab>("overview");
  const [checked, setChecked] = useState(false);
  useEffect(() => { if (!loading) setChecked(true); }, [loading]);
  if (loading || !checked) return <PageLoader />;
  if (!user || !isAdmin) return <Navigate to="/admin/login" replace />;

  const tabs: [Tab, string][] = [["overview", "Overview"], ["trips", "Trip approvals"], ["users", "Users"], ["plans", "Plans"], ["settings", "Settings"], ["errors", "Errors"], ["messages", "Messages"]];
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader title="Admin dashboard" subtitle="Private. Every action here is re-checked by the database." />
      <div className="mb-6 flex gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-card">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold ${tab === id ? "bg-ink text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>
        ))}
      </div>
      {tab === "overview" && <Overview />}
      {tab === "trips" && <Trips />}
      {tab === "users" && <Users />}
      {tab === "plans" && <Plans />}
      {tab === "settings" && <SettingsTab />}
      {tab === "errors" && <Errors />}
      {tab === "messages" && <Messages />}
    </div>
  );
}

const volume = (v: Record<string, number> | undefined) => {
  const entries = Object.entries(v ?? {});
  return entries.length ? entries.map(([c, cents]) => formatMoney(cents, c)).join(" · ") : formatMoney(0, "USD");
};

function Overview() {
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [notes, setNotes] = useState<{ id: string; type: string; title: string; body: string | null; read_at: string | null; created_at: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setStats(await rpc("admin_stats"));
      const { data } = await supabase.from("admin_notifications").select("*").order("created_at", { ascending: false }).limit(30);
      setNotes(data ?? []);
    } catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (error) return <ErrorBox message={error} />;
  if (!stats) return <PageLoader />;
  const s = stats as Record<string, number> & { expense_volume_by_currency: Record<string, number>; payment_volume_by_currency: Record<string, number> };
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Registered users" value={s.registered_users} hint={`${s.guest_sessions} guest sessions · ${s.suspended_users} suspended`} />
        <Stat label="Trips" value={s.total_trips} hint={`${s.active_trips} active · ${s.pending_trips} awaiting approval`} />
        <Stat label="Expenses" value={s.total_expenses} hint={volume(s.expense_volume_by_currency)} />
        <Stat label="Confirmed payment volume" value={volume(s.payment_volume_by_currency)} hint={`${s.payments_awaiting_confirmation} awaiting confirmation`} />
        <Stat label="Premium members" value={s.premium_members} />
        <Stat label="Subscription revenue" value={formatMoney(s.subscription_revenue_monthly_cents, "USD")} hint="per month · no billing provider connected" />
        <Stat label="Errors (24h)" value={s.errors_24h} tone={s.errors_24h > 0 ? "red" : undefined} />
        <Stat label="AI requests (24h)" value={s.ai_requests_24h} />
      </div>
      <section className="card p-5 sm:p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">System notifications</h2>
          <button className="text-sm font-semibold text-brand" onClick={() => void rpc("admin_mark_notifications_read").then(load)}>Mark all read</button>
        </div>
        <ul className="mt-3 divide-y divide-slate-100">
          {notes.length === 0 && <li className="py-4 text-sm text-slate-500">No notifications.</li>}
          {notes.map((n) => (
            <li key={n.id} className={`py-3 text-sm ${n.read_at ? "text-slate-500" : ""}`}>
              <div className="flex justify-between"><b>{n.title}</b><span className="text-xs text-slate-400">{timeAgo(n.created_at)}</span></div>
              {n.body && <div className="text-slate-600">{n.body}</div>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Trips() {
  const toast = useToast();
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from("trips").select("*").order("created_at", { ascending: false }).limit(100);
    setTrips((data as Trip[]) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const decide = async (id: string, approve: boolean) => {
    setBusy(id);
    try { await rpc("admin_decide_trip", { p_trip: id, p_approve: approve }); toast(approve ? "Trip approved" : "Trip rejected"); await load(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };
  if (!trips) return <PageLoader />;
  const pending = trips.filter((t) => t.status === "pending_approval");
  return (
    <div className="space-y-6">
      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">Waiting for approval ({pending.length})</h2>
        <p className="mt-1 text-xs text-slate-500">New trips need approval only when "Require trip approval" is on in Settings.</p>
        <ul className="mt-3 divide-y divide-slate-100">
          {pending.length === 0 && <li className="py-4 text-sm text-slate-500">Nothing to review.</li>}
          {pending.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex-1 text-sm"><b>{t.name}</b> — {t.destination}<div className="text-xs text-slate-500">{formatDate(t.start_date)} – {formatDate(t.end_date)} · created {timeAgo(t.created_at)}</div></div>
              <button className="btn-green py-2" disabled={!!busy} onClick={() => void decide(t.id, true)}><Check size={15} /> Approve</button>
              <button className="btn-danger py-2" disabled={!!busy} onClick={() => void decide(t.id, false)}><X size={15} /> Reject</button>
            </li>
          ))}
        </ul>
      </section>
      <section className="card overflow-x-auto p-5 sm:p-6">
        <h2 className="text-lg font-bold">Recent trips</h2>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Trip</th><th>Destination</th><th>Dates</th><th>Status</th><th>Created</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {trips.map((t) => (
              <tr key={t.id}><td className="py-2"><Link className="font-semibold text-brand" to={`/trips/${t.id}`}>{t.name}</Link></td><td>{t.destination}</td><td className="whitespace-nowrap">{formatDate(t.start_date)}</td><td>{t.status}</td><td className="whitespace-nowrap">{formatDate(t.created_at)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Users() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const load = useCallback(async (search = "") => {
    try { setUsers(await rpc<AdminUser[]>("admin_list_users", { p_search: search, p_limit: 100, p_offset: 0 })); } catch (e) { toast(errorMessage(e), "error"); }
  }, [toast]);
  useEffect(() => { void load(); void supabase.from("plans").select("*").order("sort_order").then(({ data }) => setPlans((data as Plan[]) ?? [])); }, [load]);
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast(msg); await load(q); } catch (e) { toast(errorMessage(e), "error"); } };
  return (
    <section className="card p-5 sm:p-6">
      <form onSubmit={(e) => { e.preventDefault(); void load(q); }} className="flex gap-2">
        <input className="input" placeholder="Search by email or name" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-primary">Search</button>
      </form>
      {!users ? <PageLoader /> : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">User</th><th>Type</th><th>Trips</th><th>Plan</th><th>Joined</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id} className={u.suspended_at ? "bg-rose-50/50" : ""}>
                  <td className="py-2.5"><div className="font-semibold">{u.display_name ?? "—"}{u.is_admin && <span className="chip ml-1 bg-ink text-white">admin</span>}</div><div className="text-xs text-slate-500">{u.email ?? u.id.slice(0, 8)}</div></td>
                  <td>{u.is_anonymous ? "Guest" : "Account"}</td>
                  <td>{u.trip_count}</td>
                  <td>
                    <select className="rounded-lg border border-slate-200 px-2 py-1 text-xs" value={u.plan_id}
                      onChange={(e) => void act(() => rpc("admin_grant_plan", { p_user: u.id, p_plan: e.target.value, p_until: null }), "Plan updated")}>
                      {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </td>
                  <td className="whitespace-nowrap">{formatDate(u.created_at)}</td>
                  <td>{!u.is_admin && (
                    <button className={`text-xs font-semibold ${u.suspended_at ? "text-emerald-600" : "text-red-600"}`}
                      onClick={() => void act(() => rpc("admin_set_user_suspended", { p_user: u.id, p_suspended: !u.suspended_at }), u.suspended_at ? "User restored" : "User suspended")}>
                      {u.suspended_at ? "Unsuspend" : "Suspend"}
                    </button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const toast = useToast();
  const [p, setP] = useState(plan);
  const [features, setFeatures] = useState(JSON.stringify(plan.features, null, 2));
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    let f: unknown;
    try { f = JSON.parse(features); } catch { return toast("Features must be valid JSON", "error"); }
    setBusy(true);
    try {
      await rpc("admin_upsert_plan", { p_id: p.id, p_name: p.name, p_description: p.description, p_price_cents: p.price_cents, p_currency: p.currency,
        p_interval: p.billing_interval, p_features: f, p_active: p.active, p_sort_order: p.sort_order });
      toast("Plan saved"); onSaved();
    } catch (err) { toast(errorMessage(err), "error"); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="card space-y-3 p-5">
      <div className="flex items-center justify-between"><h3 className="font-bold">{plan.id}</h3>
        <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" className="accent-brand" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Active</label></div>
      <input className="input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} placeholder="Name" />
      <input className="input" value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} placeholder="Description" />
      <div className="grid grid-cols-3 gap-2">
        <input className="input" type="number" min={0} value={p.price_cents} onChange={(e) => setP({ ...p, price_cents: Number(e.target.value) })} title="Price in cents" />
        <input className="input" value={p.currency} onChange={(e) => setP({ ...p, currency: e.target.value })} maxLength={3} />
        <select className="input" value={p.billing_interval} onChange={(e) => setP({ ...p, billing_interval: e.target.value as "month" | "year" })}><option>month</option><option>year</option></select>
      </div>
      <label className="label">Features (JSON)</label>
      <textarea className="input font-mono text-xs" rows={6} value={features} onChange={(e) => setFeatures(e.target.value)} />
      <button className="btn-primary w-full" disabled={busy}>{busy && <Spinner />} Save plan</button>
    </form>
  );
}

function Plans() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.from("plans").select("*").order("sort_order"); setPlans((data as Plan[]) ?? []); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!plans) return <PageLoader />;
  return (
    <div className="space-y-4">
      <Notice>Price is in cents (499 = 4.99). Feature keys: <code>ai_assistant</code>, <code>advanced_analytics</code>, <code>ai_trip_planner</code> (true/false) and <code>ai_messages_per_day</code> (number). Changes apply immediately. No billing provider is connected, so paid plans can only be granted from the Users tab.</Notice>
      <div className="grid gap-4 md:grid-cols-2">{plans.map((p) => <PlanEditor key={p.id + p.price_cents} plan={p} onSaved={() => void load()} />)}</div>
    </div>
  );
}

function SettingsTab() {
  const toast = useToast();
  const [approval, setApproval] = useState(false);
  const [maxTrips, setMaxTrips] = useState(20);
  useEffect(() => {
    void supabase.from("app_settings").select("key, value").then(({ data }) => {
      for (const r of data ?? []) {
        if (r.key === "require_trip_approval") setApproval(r.value === true);
        if (r.key === "max_trips_per_day") setMaxTrips(Number(r.value));
      }
    });
  }, []);
  const save = async (key: string, value: unknown) => {
    try { await rpc("admin_set_setting", { p_key: key, p_value: value }); toast("Setting saved"); } catch (e) { toast(errorMessage(e), "error"); }
  };
  return (
    <section className="card max-w-xl space-y-5 p-6">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-4 w-4 accent-brand" checked={approval} onChange={(e) => { setApproval(e.target.checked); void save("require_trip_approval", e.target.checked); }} />
        <span><b>Require approval for new trips</b><span className="block text-sm text-slate-500">New trips stay "awaiting approval" until an admin approves them in Trip approvals.</span></span>
      </label>
      <div>
        <label className="label">Max trips one user can create per day</label>
        <div className="flex gap-2"><input type="number" min={1} max={1000} className="input w-32" value={maxTrips} onChange={(e) => setMaxTrips(Number(e.target.value))} />
          <button className="btn-secondary" onClick={() => void save("max_trips_per_day", maxTrips)}>Save</button></div>
      </div>
    </section>
  );
}

function Errors() {
  const [rows, setRows] = useState<{ id: number; source: string; message: string; created_at: string; user_id: string | null }[] | null>(null);
  useEffect(() => { void supabase.from("error_logs").select("id, source, message, created_at, user_id").order("created_at", { ascending: false }).limit(100).then(({ data }) => setRows(data ?? [])); }, []);
  if (!rows) return <PageLoader />;
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-lg font-bold">Recent errors</h2>
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {rows.length === 0 && <li className="py-4 text-slate-500">No errors logged. 🎉</li>}
        {rows.map((r) => <li key={r.id} className="py-2.5"><div className="flex justify-between"><code className="text-xs font-bold text-rose-600">{r.source}</code><span className="text-xs text-slate-400">{timeAgo(r.created_at)}</span></div><div className="text-slate-700">{r.message}</div></li>)}
      </ul>
    </section>
  );
}

function Messages() {
  const [rows, setRows] = useState<{ id: string; name: string; email: string; message: string; handled_at: string | null; created_at: string }[] | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(100); setRows(data ?? []); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return <PageLoader />;
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-lg font-bold">Contact messages</h2>
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {rows.length === 0 && <li className="py-4 text-slate-500">No messages yet.</li>}
        {rows.map((r) => (
          <li key={r.id} className={`py-3 ${r.handled_at ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap justify-between gap-2"><span><b>{r.name}</b> · <a className="text-brand" href={`mailto:${r.email}`}>{r.email}</a></span><span className="text-xs text-slate-400">{timeAgo(r.created_at)}</span></div>
            <p className="mt-1 whitespace-pre-wrap text-slate-700">{r.message}</p>
            {!r.handled_at && <button className="mt-1 text-xs font-semibold text-brand" onClick={() => void rpc("admin_mark_contact_handled", { p_id: r.id }).then(load)}>Mark handled</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
