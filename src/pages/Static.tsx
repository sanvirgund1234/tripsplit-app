import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { useAuth } from "@/lib/auth";
import { errorMessage, rpc, supabase } from "@/lib/supabase";
import type { Plan } from "@/lib/types";
import { ErrorBox, Notice, PageHeader, PageLoader, Spinner } from "@/components/ui";

const FEATURE_LABELS: Record<string, string> = {
  ai_assistant: "AI expense assistant",
  advanced_analytics: "Detailed analytics (trends, per-person)",
  ai_trip_planner: "AI trip planning tools (when available)",
};

export function Pricing() {
  const { plan: myPlan } = useAuth();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  useEffect(() => { void supabase.from("plans").select("*").eq("active", true).order("sort_order").then(({ data }) => setPlans((data as Plan[]) ?? [])); }, []);
  if (!plans) return <PageLoader />;
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <PageHeader title="Plans" subtitle="Trips, expenses, joining and shared dashboards are always free." />
      <div className="grid gap-5 md:grid-cols-2">
        {plans.map((p) => (
          <div key={p.id} className={`card p-6 ${p.id !== "free" ? "ring-2 ring-brand" : ""}`}>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold">{p.name}</h2>
              {myPlan?.plan_id === p.id && <span className="chip bg-brand-50 text-brand">Your plan</span>}
            </div>
            <p className="mt-1 text-sm text-slate-500">{p.description}</p>
            <div className="mt-4 font-display text-3xl font-extrabold">{p.price_cents === 0 ? "Free" : formatMoney(p.price_cents, p.currency.toUpperCase())}<span className="text-sm font-medium text-slate-500">{p.price_cents ? ` / ${p.billing_interval}` : ""}</span></div>
            <ul className="mt-5 space-y-2 text-sm">
              {["Unlimited trips & members", "Expense tracking & custom splits", "Real-time shared dashboards", "Payment tracking & reminders"].map((f) => <li key={f} className="flex gap-2"><Check size={16} className="text-mint" />{f}</li>)}
              {Object.entries(FEATURE_LABELS).filter(([k]) => p.features[k]).map(([k, label]) => <li key={k} className="flex gap-2"><Check size={16} className="text-mint" />{label}</li>)}
              {typeof p.features.ai_messages_per_day === "number" && <li className="flex gap-2"><Check size={16} className="text-mint" />{p.features.ai_messages_per_day} AI messages per day</li>}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-6"><Notice>Online subscription checkout isn't connected yet, so Premium can't be purchased in the app today. Premium access can be granted by the TripSplit team.</Notice></div>
    </div>
  );
}

function Legal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <PageHeader title={title} subtitle="Last updated December 2026" />
      <div className="card space-y-4 p-6 text-sm leading-relaxed text-slate-700 sm:p-8 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-ink">{children}</div>
    </div>
  );
}

export function Terms() {
  return (
    <Legal title="Terms of Service">
      <p>TripSplit helps groups record shared travel expenses and see who owes whom. By using TripSplit you agree to these terms.</p>
      <h2>What TripSplit does and doesn't do</h2>
      <p>TripSplit is a record-keeping tool. It does not hold, send or receive money, and it is not a bank or payment service. Payments between members happen outside TripSplit; a payment is shown as verified only when the person who received it confirms it.</p>
      <h2>Your content</h2>
      <p>You're responsible for the accuracy of the expenses and payments you record. Trip organizers can approve or remove members and edit or delete expenses in their trips.</p>
      <h2>Acceptable use</h2>
      <p>Don't use TripSplit for unlawful purposes, to harass others, or to try to access trips you weren't invited to. We may suspend accounts that abuse the service.</p>
      <h2>AI assistant</h2>
      <p>The assistant can misunderstand requests. It only prepares changes; nothing is saved until you review and confirm it.</p>
      <h2>No warranty</h2>
      <p>TripSplit is provided "as is". To the extent permitted by law we're not liable for losses arising from its use, including disputes between trip members.</p>
    </Legal>
  );
}

export function Privacy() {
  return (
    <Legal title="Privacy Policy">
      <p>We collect only what's needed to run TripSplit.</p>
      <h2>What we store</h2>
      <p>Trip details, member names, expenses, payment records and notifications you create; your email if you create an account; and basic technical logs used to keep the service secure and fix errors.</p>
      <h2>Who can see it</h2>
      <p>A trip's financial records are visible only to its approved members. This is enforced by database security rules, not just by the app. A 4-letter invite code reveals only a trip's name, destination, dates and the names of people who haven't joined yet.</p>
      <h2>AI assistant</h2>
      <p>When you use the assistant, your message and the relevant trip details are sent to our AI provider (Anthropic) to generate a response.</p>
      <h2>Your choices</h2>
      <p>You can leave trips, change your name, and contact us to delete your account and data.</p>
    </Legal>
  );
}

export function Contact() {
  const { ensureSession, user } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState(user?.email ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await ensureSession(); await rpc("submit_contact_message", { p_name: name, p_email: email, p_message: message }); setSent(true); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <PageHeader title="Contact & support" subtitle="Questions, feedback or a problem with a trip? Send us a message." />
      {sent ? <Notice tone="success">Thanks! Your message was sent to the TripSplit team.</Notice> : (
        <form onSubmit={submit} className="card space-y-4 p-6">
          <div><label className="label" htmlFor="cn">Name</label><input id="cn" className="input" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label className="label" htmlFor="ce">Email</label><input id="ce" type="email" className="input" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><label className="label" htmlFor="cm">Message</label><textarea id="cm" className="input" rows={5} required maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} /></div>
          {error && <ErrorBox message={error} />}
          <button className="btn-primary w-full py-3" disabled={busy}>{busy && <Spinner />} Send message</button>
        </form>
      )}
    </div>
  );
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-24 text-center">
      <h1 className="text-5xl font-extrabold text-brand">404</h1>
      <p className="mt-3 text-slate-600">This page took a different flight.</p>
      <a href={import.meta.env.BASE_URL} className="btn-primary mt-6">Go home</a>
    </div>
  );
}
