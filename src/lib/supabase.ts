import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const isConfigured = Boolean(url && key);

export const supabase: SupabaseClient = createClient(url || "https://not-configured.invalid", key || "missing", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
  realtime: { params: { eventsPerSecond: 10 } },
});

/** Turn Supabase / Postgres errors into a readable sentence. */
export function errorMessage(e: unknown): string {
  if (!e) return "Something went wrong.";
  if (typeof e === "string") return e;
  const anyE = e as { message?: string; error_description?: string; details?: string; context?: unknown };
  const msg = anyE.message || anyE.error_description || "Something went wrong.";
  if (/Failed to fetch|NetworkError/i.test(msg)) return "Can't reach the server. Check your connection and try again.";
  if (/Could not find the function|schema cache/i.test(msg)) return "This feature isn't switched on yet. The site owner needs to run the latest database update (see SETUP.md).";
  if (/Anonymous sign-ins are disabled/i.test(msg)) return "Guest sessions are turned off in Supabase (Authentication > Providers > Anonymous).";
  return msg;
}

/** Call a Postgres function and throw a readable error on failure. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(errorMessage(error));
  return data as T;
}

/** Call a Supabase Edge Function and surface its JSON error message. */
export async function callFunction<T = unknown>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try { const j = await ctx.json(); if (j?.error) message = j.error; } catch { /* ignore */ }
    }
    if (/Failed to send a request|FunctionsFetchError/i.test(message)) {
      message = `The "${name}" server function is not deployed yet. See SETUP.md.`;
    }
    throw new Error(message);
  }
  return data as T;
}

export function reportError(source: string, e: unknown, details: Record<string, unknown> = {}) {
  console.error(source, e);
  void supabase.rpc("log_client_error", { p_source: source, p_message: errorMessage(e), p_details: details }).then(() => undefined, () => undefined);
}
