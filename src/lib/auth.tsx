import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { errorMessage, isConfigured, supabase } from "./supabase";

interface Profile { id: string; display_name: string | null; email: string | null; is_anonymous: boolean; payouts_enabled: boolean; stripe_account_id: string | null }
interface PlanInfo { plan_id: string; features: Record<string, boolean | number> }

interface AuthState {
  session: Session | null;
  user: User | null;
  loading: boolean;
  profile: Profile | null;
  plan: PlanInfo | null;
  isAdmin: boolean;
  /** Returns a signed-in user, creating a private guest session (anonymous auth) if needed. */
  ensureSession: () => Promise<User>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!isConfigured) { setLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const refreshProfile = useCallback(async () => {
    const uid = session?.user.id;
    if (!uid) { setProfile(null); setPlan(null); setIsAdmin(false); return; }
    const [p, pl, adm] = await Promise.all([
      supabase.from("profiles").select("id, display_name, email, is_anonymous, payouts_enabled, stripe_account_id").eq("id", uid).maybeSingle(),
      supabase.rpc("my_plan"),
      supabase.rpc("is_admin"),
    ]);
    setProfile((p.data as Profile) ?? null);
    const planRow = Array.isArray(pl.data) ? pl.data[0] : pl.data;
    setPlan(planRow ? { plan_id: planRow.plan_id, features: planRow.features ?? {} } : { plan_id: "free", features: {} });
    setIsAdmin(Boolean(adm.data));
  }, [session?.user.id]);

  useEffect(() => { void refreshProfile(); }, [refreshProfile]);

  const ensureSession = useCallback(async () => {
    if (!isConfigured) throw new Error("TripSplit's backend is not configured yet.");
    const { data } = await supabase.auth.getSession();
    if (data.session) return data.session.user;
    const { data: anon, error } = await supabase.auth.signInAnonymously();
    if (error || !anon.user) throw new Error(errorMessage(error));
    return anon.user;
  }, []);

  const signOut = useCallback(async () => { await supabase.auth.signOut(); setProfile(null); setIsAdmin(false); }, []);

  const value = useMemo<AuthState>(() => ({
    session, user: session?.user ?? null, loading, profile, plan, isAdmin, ensureSession, refreshProfile, signOut,
  }), [session, loading, profile, plan, isAdmin, ensureSession, refreshProfile, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export function hasFeature(plan: PlanInfo | null, feature: string): boolean {
  return Boolean(plan?.features?.[feature]);
}
