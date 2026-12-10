import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Bell, Menu, Sparkles, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { isConfigured, supabase } from "@/lib/supabase";
import type { Notification } from "@/lib/types";
import { timeAgo } from "./ui";

export function Logo({ light }: { light?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2">
      <img src={`${import.meta.env.BASE_URL}logo-192.png`} alt="" width={40} height={40} className={`h-10 w-10 object-contain ${light ? "rounded-xl bg-white p-0.5" : ""}`} />
      <span className={`font-display text-lg font-extrabold tracking-tight ${light ? "text-white" : "text-ink"}`}>Trip<span className="text-mint">Split</span></span>
    </Link>
  );
}

function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user) { setItems([]); return; }
    let cancelled = false;
    const load = async () => {
      const { data } = await supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(30);
      if (!cancelled) setItems((data as Notification[]) ?? []);
    };
    void load();
    const ch = supabase.channel(`notifications-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` }, () => void load())
      .subscribe();
    return () => { cancelled = true; void supabase.removeChannel(ch); };
  }, [user]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (!user) return null;
  const unread = items.filter((n) => !n.read_at).length;

  const openItem = async (n: Notification) => {
    if (!n.read_at) await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="relative" ref={ref}>
      <button className="relative rounded-xl p-2 text-slate-600 hover:bg-slate-100" onClick={() => setOpen((o) => !o)} aria-label={`Notifications (${unread} unread)`}>
        <Bell size={20} />
        {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="fade-in absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-lift">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <span className="text-sm font-bold">Notifications</span>
            {unread > 0 && <button className="text-xs font-semibold text-brand" onClick={() => void supabase.rpc("mark_all_notifications_read")}>Mark all read</button>}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">You're all caught up.</p>}
            {items.map((n) => (
              <button key={n.id} onClick={() => void openItem(n)} className={`block w-full border-b border-slate-50 px-4 py-3 text-left hover:bg-slate-50 ${n.read_at ? "" : "bg-brand-50/50"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{n.title}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">{timeAgo(n.created_at)}</span>
                </div>
                {n.body && <p className="mt-0.5 text-xs text-slate-600">{n.body}</p>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const NAV = [
  { to: "/trips", label: "My Trips" },
  { to: "/trips/new", label: "Create Trip" },
  { to: "/join", label: "Join Trip" },
  { to: "/stays", label: "Find Stays" },
  { to: "/assistant", label: "AI Assistant" },
];

export default function Layout() {
  const { user, isAdmin } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useEffect(() => { setMobileOpen(false); window.scrollTo(0, 0); }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      {!isConfigured && (
        <div className="bg-amber-500 px-4 py-2 text-center text-sm font-medium text-white">
          The backend isn't configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see SETUP.md).
        </div>
      )}
      <header className="sticky top-0 z-40 border-b border-slate-100 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end
                className={({ isActive }) => `rounded-xl px-3 py-2 text-sm font-semibold transition ${isActive ? "bg-brand-50 text-brand" : "text-slate-600 hover:bg-slate-100"}`}>
                {n.to === "/assistant" && <Sparkles size={14} className="mr-1 inline text-mint" />}{n.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-1">
            <NotificationBell />
            {isAdmin && <Link to="/admin" className="hidden rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 sm:block">Admin</Link>}
            <Link to="/settings" className="hidden rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 sm:block">{user ? "Settings" : "Sign in"}</Link>
            <button className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 md:hidden" onClick={() => setMobileOpen((o) => !o)} aria-label="Menu">
              {mobileOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
        {mobileOpen && (
          <nav className="fade-in border-t border-slate-100 bg-white px-4 py-3 md:hidden">
            {[...NAV, { to: "/settings", label: user ? "Settings" : "Sign in" }, ...(isAdmin ? [{ to: "/admin", label: "Admin" }] : [])].map((n) => (
              <NavLink key={n.to} to={n.to} end className={({ isActive }) => `block rounded-xl px-3 py-3 text-base font-semibold ${isActive ? "bg-brand-50 text-brand" : "text-slate-700"}`}>{n.label}</NavLink>
            ))}
          </nav>
        )}
      </header>
      <main className="flex-1"><Outlet /></main>
      <Footer />
    </div>
  );
}

export function Footer() {
  return (
    <footer className="mt-16 border-t border-slate-200 bg-white">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 md:grid-cols-4">
        <div className="sm:col-span-2 md:col-span-1">
          <Logo />
          <p className="mt-3 text-sm text-slate-500">Don't split friends. Split expenses.</p>
        </div>
        <div>
          <h4 className="text-sm font-bold">Product</h4>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li><Link to="/trips/new" className="hover:text-brand">Create a trip</Link></li>
            <li><Link to="/join" className="hover:text-brand">Join a trip</Link></li>
            <li><Link to="/stays" className="hover:text-brand">Find hotels &amp; resorts</Link></li>
            <li><Link to="/assistant" className="hover:text-brand">AI assistant</Link></li>
            <li><Link to="/pricing" className="hover:text-brand">Plans</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-bold">Legal</h4>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li><Link to="/terms" className="hover:text-brand">Terms of Service</Link></li>
            <li><Link to="/privacy" className="hover:text-brand">Privacy Policy</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-bold">Contact</h4>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li><Link to="/contact" className="hover:text-brand">Contact & support</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-100 py-4 text-center text-xs text-slate-400">© {new Date().getFullYear()} TripSplit</div>
    </footer>
  );
}
