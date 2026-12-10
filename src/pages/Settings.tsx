import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Crown, LogOut, Mail, ShieldCheck, User } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { errorMessage, supabase } from "@/lib/supabase";
import { ErrorBox, Notice, PageHeader, Spinner, useToast } from "@/components/ui";

export default function Settings() {
  const { user, profile, plan, refreshProfile, signOut, loading } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(false);
  useEffect(() => { setName(profile?.display_name ?? ""); }, [profile?.display_name]);

  if (loading) return null;
  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-10">
        <PageHeader title="Settings" />
        <Notice>You're not signed in on this device. <Link to="/login" className="font-semibold underline">Sign in</Link> to an existing account, or start by creating or joining a trip — no account needed.</Notice>
      </div>
    );
  }
  const isGuest = user.is_anonymous;
  const pendingEmail = user.new_email;

  const saveName = async (e: FormEvent) => {
    e.preventDefault(); setBusy("name"); setError(null);
    const { error: err } = await supabase.from("profiles").update({ display_name: name.trim() || null }).eq("id", user.id);
    if (err) setError(errorMessage(err)); else { toast("Profile saved"); await refreshProfile(); }
    setBusy(null);
  };

  const upgrade = async (e: FormEvent) => {
    e.preventDefault(); setBusy("email"); setError(null);
    const { error: err } = await supabase.auth.updateUser({ email: email.trim() }, { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}settings` });
    if (err) setError(errorMessage(err)); else setEmailSent(true);
    setBusy(null);
  };

  const setPw = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    if (password.length < 8) return setError("Use at least 8 characters.");
    setBusy("pw");
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) setError(errorMessage(err)); else { toast("Password saved"); setPassword(""); }
    setBusy(null);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <PageHeader title="Settings" />
      {error && <ErrorBox message={error} />}

      <section className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold"><User size={18} /> Profile</h2>
        <form onSubmit={saveName} className="mt-4 flex gap-2">
          <input className="input" maxLength={60} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn-primary" disabled={busy === "name"}>{busy === "name" && <Spinner />} Save</button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Your name in each trip can be changed on that trip's Members page.</p>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck size={18} /> Account</h2>
        {isGuest ? (
          <>
            <p className="mt-2 text-sm text-slate-600">You're using a private guest session saved in this browser. Add your email to turn it into a free account so you keep your trips if you switch devices or clear your browser.</p>
            {emailSent || pendingEmail ? (
              <div className="mt-4"><Notice tone="success"><Mail size={14} className="mr-1 inline" /> Check {pendingEmail || email} for a confirmation link. After confirming, come back here to set a password.</Notice></div>
            ) : (
              <form onSubmit={upgrade} className="mt-4 flex gap-2">
                <input type="email" required className="input" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                <button className="btn-primary" disabled={busy === "email"}>{busy === "email" && <Spinner />} Create account</button>
              </form>
            )}
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">Signed in as <b>{user.email}</b>. Your trips sync across all your devices.</p>
            <form onSubmit={setPw} className="mt-4 flex gap-2">
              <input type="password" className="input" placeholder="New password (min. 8 characters)" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              <button className="btn-secondary" disabled={busy === "pw"}>{busy === "pw" && <Spinner />} Set password</button>
            </form>
          </>
        )}
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Crown size={18} /> Plan</h2>
        <p className="mt-2 text-sm text-slate-600">You're on the <b className="capitalize">{plan?.plan_id ?? "free"}</b> plan.</p>
        <Link to="/pricing" className="btn-secondary mt-3 py-2">Compare plans</Link>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">Sign out</h2>
        {isGuest && <p className="mt-2 text-sm text-amber-700">Warning: you're a guest. If you sign out without creating an account, you'll lose access to your trips on this device.</p>}
        <button className="btn-danger mt-3" onClick={() => void signOut().then(() => navigate("/"))}><LogOut size={16} /> Sign out</button>
      </section>
    </div>
  );
}

export function Login() {
  const { user, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "link">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    if (mode === "password") {
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (err) setError(errorMessage(err)); else { await refreshProfile(); navigate("/trips"); }
    } else {
      const { error: err } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}trips` } });
      if (err) setError(errorMessage(err)); else setSent(true);
    }
    setBusy(false);
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <PageHeader title="Sign in" subtitle="For people who created a TripSplit account." />
      {user?.is_anonymous && <div className="mb-4"><Notice tone="warn">You have a guest session on this device. Signing in to another account will replace it, and trips you joined as a guest won't move over. To keep them, create an account from Settings instead.</Notice></div>}
      <form onSubmit={submit} className="card space-y-4 p-6">
        <div className="flex rounded-xl bg-slate-100 p-1">
          {(["password", "link"] as const).map((m) => (
            <button type="button" key={m} onClick={() => setMode(m)} className={`flex-1 rounded-lg py-2 text-sm font-semibold ${mode === m ? "bg-white shadow-sm" : "text-slate-500"}`}>{m === "password" ? "Password" : "Email link"}</button>
          ))}
        </div>
        <div><label className="label" htmlFor="em">Email</label><input id="em" type="email" required className="input" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        {mode === "password" && <div><label className="label" htmlFor="pw">Password</label><input id="pw" type="password" required className="input" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>}
        {sent && <Notice tone="success">Check your email for a sign-in link.</Notice>}
        {error && <ErrorBox message={error} />}
        <button className="btn-primary w-full py-3" disabled={busy}>{busy && <Spinner />} {mode === "password" ? "Sign in" : "Email me a link"}</button>
        <p className="text-center text-xs text-slate-500">No account? You don't need one — just <Link to="/trips/new" className="font-semibold text-brand">create</Link> or <Link to="/join" className="font-semibold text-brand">join</Link> a trip.</p>
      </form>
    </div>
  );
}
