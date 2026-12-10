import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BarChart3, Bell, CheckCircle2, MessageSquareText, PlusCircle, Receipt, ShieldCheck, Sparkles, Ticket, Users, Wallet } from "lucide-react";

// Travel photography (Unsplash, free to use). If an image can't load, a branded gradient is shown instead.
const PHOTOS = {
  hero: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1600&q=80",
  friends: "https://images.unsplash.com/photo-1528543606781-2f6e6857f318?auto=format&fit=crop&w=1200&q=80",
  road: "https://images.unsplash.com/photo-1469854523086-cc02fe5d8800?auto=format&fit=crop&w=1200&q=80",
  city: "https://images.unsplash.com/photo-1499856871958-5b9627545d1a?auto=format&fit=crop&w=1200&q=80",
  mountains: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1200&q=80",
};

export function TravelPhoto({ src, alt, className = "", gradient = "from-brand to-mint" }: { src: string; alt: string; className?: string; gradient?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className={`bg-gradient-to-br ${gradient} ${className}`} role="img" aria-label={alt} />;
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={`object-cover ${className}`} />;
}

const FEATURES = [
  { icon: Receipt, title: "Track every expense", body: "Log who paid, who owes and how much — split equally, by exact amounts or by percentage, with multiple payers." },
  { icon: Wallet, title: "Clear balances", body: "See exactly who owes whom with the fewest payments needed to settle up. Calculated to the cent." },
  { icon: Users, title: "One organizer, whole group", body: "Create the trip for everyone. Friends join with a 4-letter code and you approve who gets in." },
  { icon: Bell, title: "Live for everyone", body: "When someone adds an expense, the whole group sees it instantly on every device — no refreshing." },
  { icon: BarChart3, title: "Trip analytics", body: "Spending by category and by day, budget progress, and who has covered the most." },
  { icon: ShieldCheck, title: "Private by design", body: "Financial records are only visible to approved trip members, enforced by the database itself." },
];

const STEPS = [
  { icon: PlusCircle, title: "Create a trip", body: "Name it, add the destination, dates and your group. You get a 4-letter invite code." },
  { icon: Ticket, title: "Invite your friends", body: "Share the code or a secure invite link. Approve each person who asks to join." },
  { icon: Receipt, title: "Add expenses as you go", body: "Dinner, hotel, gas — anyone in the group can log what they paid and how to split it." },
  { icon: CheckCircle2, title: "Settle up", body: "TripSplit shows the simplest way to pay each other back and tracks confirmed payments." },
];

export default function Home() {
  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <TravelPhoto src={PHOTOS.hero} alt="Turquoise beach with palm trees" className="absolute inset-0 h-full w-full" gradient="from-brand-dark via-brand to-mint" />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/80 via-slate-900/55 to-slate-900/10" />
        <div className="relative mx-auto max-w-6xl px-4 py-24 sm:py-32">
          <div className="max-w-2xl fade-in">
            <span className="chip bg-white/15 text-white backdrop-blur"><Sparkles size={12} /> Don't Split Friends. Split Expenses.</span>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.05] text-white sm:text-6xl">Travel Together.<br />Split Smarter.</h1>
            <p className="mt-5 max-w-xl text-lg text-slate-200">Plan group trips, track shared expenses, and manage everyone's balances in one place.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/trips/new" className="btn-primary px-6 py-3.5 text-base">Create Trip <ArrowRight size={18} /></Link>
              <Link to="/join" className="btn bg-white/95 px-6 py-3.5 text-base text-ink hover:bg-white">Join Trip</Link>
            </div>
            <p className="mt-4 text-sm text-slate-300">No sign-up needed to start. Create an account later to keep your trips on every device.</p>
          </div>
        </div>
      </section>

      {/* Overview */}
      <section className="mx-auto max-w-6xl px-4 py-20">
        <div className="grid items-center gap-12 md:grid-cols-2">
          <div>
            <p className="text-sm font-bold uppercase tracking-wider text-brand">Why TripSplit</p>
            <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Money talk shouldn't ruin a great trip.</h2>
            <p className="mt-4 text-slate-600">Group trips get messy fast: one person books the hotel, another covers dinner, someone else pays for gas. TripSplit keeps every expense attached to the right trip and shows, at any moment:</p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {["Who paid for each expense", "Who owes money, and to whom", "Exactly how much each person owes", "When each expense happened", "Which trip it belongs to", "Whether the debt has been paid"].map((t) => (
                <li key={t} className="flex items-start gap-2 text-sm font-medium"><CheckCircle2 size={18} className="mt-0.5 shrink-0 text-mint" />{t}</li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <TravelPhoto src={PHOTOS.friends} alt="Friends traveling together" className="h-64 w-full rounded-3xl shadow-card" gradient="from-brand to-cyan-400" />
            <TravelPhoto src={PHOTOS.road} alt="Road trip van" className="mt-10 h-64 w-full rounded-3xl shadow-card" gradient="from-mint to-brand" />
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="bg-white py-20">
        <div className="mx-auto max-w-6xl px-4">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-extrabold sm:text-4xl">Everything your group needs</h2>
            <p className="mt-3 text-slate-600">Built for the way friends actually travel.</p>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <div key={title} className="card p-6 transition hover:-translate-y-0.5 hover:shadow-lift">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand"><Icon size={22} /></div>
                <h3 className="mt-4 text-lg font-bold">{title}</h3>
                <p className="mt-1.5 text-sm text-slate-600">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-6xl px-4 py-20">
        <h2 className="text-center text-3xl font-extrabold sm:text-4xl">How it works</h2>
        <div className="mt-12 grid gap-6 md:grid-cols-4">
          {STEPS.map(({ icon: Icon, title, body }, i) => (
            <div key={title} className="relative">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand font-display font-extrabold text-white">{i + 1}</span>
                <Icon size={20} className="text-mint" />
              </div>
              <h3 className="mt-4 font-bold">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* AI */}
      <section className="mx-auto max-w-6xl px-4">
        <div className="overflow-hidden rounded-3xl bg-ink text-white shadow-lift">
          <div className="grid md:grid-cols-2">
            <div className="p-8 sm:p-12">
              <span className="chip bg-mint/20 text-mint"><Sparkles size={12} /> AI expense assistant</span>
              <h2 className="mt-4 text-3xl font-extrabold">Just say what happened.</h2>
              <p className="mt-3 text-slate-300">Type it like you'd text a friend. The assistant understands people, trips, amounts and dates, prepares the expense, and asks you to confirm before anything is saved.</p>
              <Link to="/assistant" className="btn-green mt-6">Try the assistant <ArrowRight size={16} /></Link>
            </div>
            <div className="space-y-3 bg-white/5 p-8 sm:p-12">
              {[
                "Sarah paid $150 for the hotel. Split it between five people.",
                "John owes me $30 for dinner on our Miami trip.",
                "How much did we spend on transportation?",
              ].map((q) => (
                <div key={q} className="flex items-start gap-3 rounded-2xl bg-white/10 p-4 text-sm"><MessageSquareText size={18} className="mt-0.5 shrink-0 text-mint" />“{q}”</div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Destinations strip */}
      <section className="mx-auto max-w-6xl px-4 py-20">
        <div className="grid gap-4 sm:grid-cols-3">
          {[{ src: PHOTOS.city, label: "City breaks" }, { src: PHOTOS.mountains, label: "Mountain escapes" }, { src: PHOTOS.hero, label: "Beach weekends" }].map((p) => (
            <div key={p.label} className="group relative h-56 overflow-hidden rounded-3xl">
              <TravelPhoto src={p.src} alt={p.label} className="h-full w-full transition duration-500 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 to-transparent" />
              <span className="absolute bottom-4 left-5 font-display text-lg font-bold text-white">{p.label}</span>
            </div>
          ))}
        </div>
        <div className="mt-14 text-center">
          <h2 className="text-3xl font-extrabold">Ready for your next trip?</h2>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/trips/new" className="btn-primary px-6 py-3.5 text-base">Create Trip</Link>
            <Link to="/join" className="btn-secondary px-6 py-3.5 text-base">I have a code</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
