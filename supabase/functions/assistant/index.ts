// TripSplit AI expense assistant (Supabase Edge Function, Deno).
//
// Reads the caller's trips with THEIR OWN permissions (RLS applies), lets Claude look things up
// through read-only tools, and returns *proposed* changes. Nothing is written here: the user
// confirms each proposal in the app, which then calls the validated save_expense /
// create_payment_request database functions.
//
// Required secret:  ANTHROPIC_API_KEY   (supabase secrets set ANTHROPIC_API_KEY=...)
// Optional secret:  ANTHROPIC_MODEL     (defaults to claude-opus-5-5)

import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  CATEGORIES, computeBalances, simplifyDebts, splitEqual, splitPercent, validateExpense, formatMoney,
} from "../_shared/money.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

interface Ctx {
  trips: Map<string, {
    id: string; name: string; destination: string; start_date: string; end_date: string; currency: string; status: string;
    my_member_id: string; members: { id: string; name: string; joined: boolean }[];
    expenses: { id: string; description: string; amount_cents: number; category: string; expense_date: string; notes: string | null;
      payers: { member_id: string; amount_cents: number }[]; participants: { member_id: string; share_cents: number }[] }[];
    payments: { from_member_id: string; to_member_id: string; amount_cents: number; status: string }[];
  }>;
}

async function loadContext(db: SupabaseClient, userId: string): Promise<Ctx> {
  const { data: mine, error } = await db.from("trip_members").select("id, trip_id, trips(*)").eq("user_id", userId).eq("status", "active");
  if (error) throw error;
  const rows = (mine ?? []) as unknown as { id: string; trip_id: string; trips: Record<string, string> }[];
  const ids = rows.map((r) => r.trip_id);
  const ctx: Ctx = { trips: new Map() };
  if (!ids.length) return ctx;
  const [members, expenses, payments] = await Promise.all([
    db.from("trip_members").select("id, trip_id, display_name, user_id").in("trip_id", ids).eq("status", "active"),
    db.from("expenses").select("id, trip_id, description, amount_cents, category, expense_date, notes, expense_payers(member_id, amount_cents), expense_participants(member_id, share_cents)").in("trip_id", ids).is("deleted_at", null),
    db.from("payments").select("trip_id, from_member_id, to_member_id, amount_cents, status").in("trip_id", ids),
  ]);
  for (const r of rows) {
    const t = r.trips;
    ctx.trips.set(r.trip_id, {
      id: r.trip_id, name: t.name, destination: t.destination, start_date: t.start_date, end_date: t.end_date, currency: t.currency, status: t.status,
      my_member_id: r.id,
      members: (members.data ?? []).filter((m) => m.trip_id === r.trip_id).map((m) => ({ id: m.id, name: m.display_name, joined: !!m.user_id })),
      // deno-lint-ignore no-explicit-any
      expenses: (expenses.data ?? []).filter((e: any) => e.trip_id === r.trip_id).map((e: any) => ({
        id: e.id, description: e.description, amount_cents: e.amount_cents, category: e.category, expense_date: e.expense_date, notes: e.notes,
        payers: e.expense_payers ?? [], participants: e.expense_participants ?? [],
      })),
      payments: (payments.data ?? []).filter((p) => p.trip_id === r.trip_id),
    });
  }
  return ctx;
}

const tools: Anthropic.Tool[] = [
  {
    name: "get_trip_summary",
    description: "Get balances (who owes whom), totals by category and by person for one trip. Use for questions like 'who owes money' or 'how much did we spend on X'.",
    input_schema: { type: "object", properties: { trip_id: { type: "string" } }, required: ["trip_id"] },
  },
  {
    name: "list_expenses",
    description: "List existing expenses in a trip, optionally filtered. Use to check for duplicates before proposing a new expense, or to answer detailed questions.",
    input_schema: {
      type: "object",
      properties: {
        trip_id: { type: "string" },
        category: { type: "string", enum: CATEGORIES.map((c) => c.id) },
        member_id: { type: "string", description: "Only expenses this member paid for or shares in" },
        search: { type: "string", description: "Case-insensitive text to match in the description" },
      },
      required: ["trip_id"],
    },
  },
  {
    name: "propose_expense",
    description: "Prepare a new expense for the user to confirm. This does NOT save anything. Amounts are decimal numbers in the trip currency (e.g. 30 or 12.50). " +
      "For 'X owes me $30 for dinner', the user paid 30 and X's share is 30 (split type exact). " +
      "For 'split between five people' use split type equal and list exactly those five members.",
    input_schema: {
      type: "object",
      properties: {
        trip_id: { type: "string" },
        description: { type: "string" },
        amount: { type: "number", description: "Total amount" },
        expense_date: { type: "string", description: "YYYY-MM-DD" },
        category: { type: "string", enum: CATEGORIES.map((c) => c.id) },
        notes: { type: "string" },
        payers: {
          type: "array", description: "Who paid and how much. Amounts must add up to the total.",
          items: { type: "object", properties: { member_id: { type: "string" }, amount: { type: "number" } }, required: ["member_id", "amount"] },
        },
        split_type: { type: "string", enum: ["equal", "exact", "percent"] },
        participants: {
          type: "array", description: "Who shares the cost. For exact give amount; for percent give percent; for equal just member_id.",
          items: { type: "object", properties: { member_id: { type: "string" }, amount: { type: "number" }, percent: { type: "number" } }, required: ["member_id"] },
        },
      },
      required: ["trip_id", "description", "amount", "expense_date", "category", "payers", "split_type", "participants"],
    },
  },
  {
    name: "propose_payment_request",
    description: "Prepare a payment request from the user to another member, for the user to confirm. Does NOT send anything.",
    input_schema: {
      type: "object",
      properties: { trip_id: { type: "string" }, payer_member_id: { type: "string" }, amount: { type: "number" }, message: { type: "string" } },
      required: ["trip_id", "payer_member_id", "amount"],
    },
  },
];

type Proposal =
  | { id: string; kind: "expense"; trip_id: string; trip_name: string; currency: string; summary: string; payload: Record<string, unknown> }
  | { id: string; kind: "payment_request"; trip_id: string; trip_name: string; currency: string; summary: string; payload: Record<string, unknown> };

const toCents = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) : NaN);

function runTool(name: string, input: Record<string, unknown>, ctx: Ctx, proposals: Proposal[]): string {
  const trip = ctx.trips.get(String(input.trip_id ?? ""));
  if (!trip) return JSON.stringify({ error: "Unknown trip_id. Use one of the trip ids from the context." });
  const memberName = (id: string) => trip.members.find((m) => m.id === id)?.name ?? "unknown";
  const money = (c: number) => formatMoney(c, trip.currency);

  if (name === "get_trip_summary") {
    const bal = computeBalances(trip.members.map((m) => m.id), trip.expenses, trip.payments);
    const byCat: Record<string, string> = {};
    for (const c of CATEGORIES) {
      const s = trip.expenses.filter((e) => e.category === c.id).reduce((a, e) => a + e.amount_cents, 0);
      if (s) byCat[c.label] = money(s);
    }
    return JSON.stringify({
      trip: trip.name, total_spent: money(trip.expenses.reduce((a, e) => a + e.amount_cents, 0)), expense_count: trip.expenses.length,
      balances: trip.members.map((m) => ({ name: m.name, member_id: m.id, net: money(bal.get(m.id) ?? 0), meaning: (bal.get(m.id) ?? 0) > 0 ? "is owed" : (bal.get(m.id) ?? 0) < 0 ? "owes" : "settled" })),
      settle_up: simplifyDebts(bal).map((d) => `${memberName(d.from)} owes ${memberName(d.to)} ${money(d.amount_cents)}`),
      spending_by_category: byCat,
      payments_waiting_for_confirmation: trip.payments.filter((p) => p.status === "awaiting_confirmation").length,
    });
  }

  if (name === "list_expenses") {
    const search = String(input.search ?? "").toLowerCase();
    const list = trip.expenses.filter((e) =>
      (!input.category || e.category === input.category) &&
      (!input.member_id || e.payers.some((p) => p.member_id === input.member_id) || e.participants.some((p) => p.member_id === input.member_id)) &&
      (!search || e.description.toLowerCase().includes(search)))
      .sort((a, b) => b.expense_date.localeCompare(a.expense_date)).slice(0, 40);
    return JSON.stringify({
      count: list.length, total: money(list.reduce((a, e) => a + e.amount_cents, 0)),
      expenses: list.map((e) => ({
        description: e.description, amount: money(e.amount_cents), date: e.expense_date, category: e.category,
        paid_by: e.payers.map((p) => `${memberName(p.member_id)} ${money(p.amount_cents)}`),
        shares: e.participants.map((p) => `${memberName(p.member_id)} ${money(p.share_cents)}`),
      })),
    });
  }

  if (trip.status !== "active") return JSON.stringify({ error: `The trip is ${trip.status}; changes are not allowed.` });
  const isMember = (id: unknown) => trip.members.some((m) => m.id === id);

  if (name === "propose_expense") {
    const amount = toCents(input.amount);
    const payersIn = (input.payers as { member_id: string; amount: number }[] | undefined) ?? [];
    const partsIn = (input.participants as { member_id: string; amount?: number; percent?: number }[] | undefined) ?? [];
    const splitType = String(input.split_type) as "equal" | "exact" | "percent";
    if (![...payersIn, ...partsIn].every((p) => isMember(p.member_id))) return JSON.stringify({ error: "Every member_id must be a member of this trip." });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.expense_date))) return JSON.stringify({ error: "expense_date must be YYYY-MM-DD" });
    const payers = payersIn.map((p) => ({ member_id: p.member_id, amount_cents: toCents(p.amount) }));
    let participants: { member_id: string; share_cents: number; percent: number | null }[];
    try {
      if (splitType === "equal") {
        const s = splitEqual(amount, partsIn.length);
        participants = partsIn.map((p, i) => ({ member_id: p.member_id, share_cents: s[i], percent: null }));
      } else if (splitType === "percent") {
        const s = splitPercent(amount, partsIn.map((p) => Number(p.percent ?? 0)));
        participants = partsIn.map((p, i) => ({ member_id: p.member_id, share_cents: s[i], percent: Number(p.percent ?? 0) }));
      } else {
        participants = partsIn.map((p) => ({ member_id: p.member_id, share_cents: toCents(p.amount), percent: null }));
      }
    } catch (e) { return JSON.stringify({ error: (e as Error).message }); }
    const problems = validateExpense(amount, splitType, payers, participants);
    if (problems.length) return JSON.stringify({ error: problems.join(" ") });
    const id = crypto.randomUUID();
    const summary = `${input.description}: ${money(amount)} on ${input.expense_date}. Paid by ${payers.map((p) => `${memberName(p.member_id)} (${money(p.amount_cents)})`).join(", ")}. ` +
      `Shares: ${participants.map((p) => `${memberName(p.member_id)} ${money(p.share_cents)}`).join(", ")}.`;
    proposals.push({
      id, kind: "expense", trip_id: trip.id, trip_name: trip.name, currency: trip.currency, summary,
      payload: {
        p_trip: trip.id, p_expense_id: null, p_description: String(input.description).slice(0, 200), p_amount_cents: amount,
        p_category: input.category, p_expense_date: input.expense_date, p_notes: input.notes ?? null, p_split_type: splitType,
        p_payers: payers, p_participants: participants, p_client_request_id: id,
      },
    });
    return JSON.stringify({ status: "Proposal shown to the user with Confirm / Cancel buttons. It is NOT saved until they confirm.", summary });
  }

  if (name === "propose_payment_request") {
    const amount = toCents(input.amount);
    if (!isMember(input.payer_member_id) || input.payer_member_id === trip.my_member_id) return JSON.stringify({ error: "payer_member_id must be another member of this trip." });
    if (!(amount > 0)) return JSON.stringify({ error: "Amount must be greater than zero." });
    const id = crypto.randomUUID();
    const summary = `Request ${money(amount)} from ${memberName(String(input.payer_member_id))}${input.message ? `: “${input.message}”` : ""}`;
    proposals.push({
      id, kind: "payment_request", trip_id: trip.id, trip_name: trip.name, currency: trip.currency, summary,
      payload: { p_trip: trip.id, p_payer_member: input.payer_member_id, p_amount_cents: amount, p_expense_id: null, p_message: input.message ?? null },
    });
    return JSON.stringify({ status: "Proposal shown to the user for confirmation. Not sent yet.", summary });
  }
  return JSON.stringify({ error: `Unknown tool ${name}` });
}

function systemPrompt(ctx: Ctx, today: string): string {
  const trips = [...ctx.trips.values()].map((t) => ({
    trip_id: t.id, name: t.name, destination: t.destination, dates: `${t.start_date} to ${t.end_date}`, currency: t.currency, status: t.status,
    you_are_member_id: t.my_member_id, members: t.members.map((m) => ({ member_id: m.id, name: m.name })),
  }));
  return `You are the TripSplit expense assistant. You help a traveler record shared expenses and understand balances for their group trips.
Today is ${today}. The user ("me", "I") is the member listed as you_are_member_id in each trip.

The user's trips:
${JSON.stringify(trips, null, 1)}

How to work:
- Match people and trips by name, loosely (first names, nicknames, destination names). If more than one trip or person could match, or the trip isn't clear and the user has several active trips, ask a short clarifying question instead of guessing.
- If the amount, the payer, or who shares the cost is missing or ambiguous, ask. Assume today's date only when no date is mentioned.
- Before proposing an expense, use list_expenses to check whether it already exists, and mention a likely duplicate.
- To change records you can only PROPOSE (propose_expense, propose_payment_request). The app shows the user Confirm / Cancel buttons. Never say a change has been saved or sent; say it's ready for them to confirm.
- People mentioned who aren't trip members can't be added by you; tell the user to add them on the Members page first.
- Use get_trip_summary for balance and spending questions and answer with the exact figures it returns.
- You cannot move money, book hotels, or make reservations. Payments happen outside the app and are confirmed by the recipient.
- Keep replies short, friendly and plain. Use the trip's currency.`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = req.headers.get("Authorization") ?? "";
  const db = createClient(url, anonKey, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: userData } = await db.auth.getUser();
  const user = userData.user;
  if (!user) return json({ error: "Please start a trip session first." }, 401);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "The AI assistant isn't connected yet: the ANTHROPIC_API_KEY secret is not set on the server." }, 503);

  // Plan limits
  const { data: planRows } = await db.rpc("my_plan");
  const features = (Array.isArray(planRows) ? planRows[0]?.features : planRows?.features) ?? {};
  if (!features.ai_assistant) return json({ error: "The AI assistant isn't included in your plan." }, 403);
  const limit = Number(features.ai_messages_per_day ?? 20);
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", since);
  if ((count ?? 0) >= limit) return json({ error: `You've reached your daily limit of ${limit} assistant messages.` }, 429);

  let body: { messages?: { role: "user" | "assistant"; content: string }[]; today?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const history = (body.messages ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!history.length || history[history.length - 1].role !== "user") return json({ error: "Send a message." }, 400);
  while (history.length && history[0].role !== "user") history.shift();

  try {
    const ctx = await loadContext(db, user.id);
    const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today ?? "") ? body.today! : new Date().toISOString().slice(0, 10);
    const client = new Anthropic({ apiKey });
    const model = Deno.env.get("ANTHROPIC_MODEL") || "claude-opus-5-5";
    const messages: Anthropic.MessageParam[] = history;
    const proposals: Proposal[] = [];
    let reply = "";
    let inTok = 0, outTok = 0;

    for (let i = 0; i < 6; i++) {
      // deno-lint-ignore no-explicit-any
      const response: any = await client.beta.messages.create({
        model, max_tokens: 16000, system: systemPrompt(ctx, today), tools, messages,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        // deno-lint-ignore no-explicit-any
      } as any);
      inTok += response.usage?.input_tokens ?? 0; outTok += response.usage?.output_tokens ?? 0;
      if (response.stop_reason === "refusal") { reply = "Sorry, I can't help with that request."; break; }
      messages.push({ role: "assistant", content: response.content });
      // deno-lint-ignore no-explicit-any
      const text = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
      if (text) reply = text;
      if (response.stop_reason !== "tool_use") break;
      // deno-lint-ignore no-explicit-any
      const results = response.content.filter((b: any) => b.type === "tool_use").map((b: any) => ({
        type: "tool_result" as const, tool_use_id: b.id, content: runTool(b.name, (b.input ?? {}) as Record<string, unknown>, ctx, proposals),
      }));
      messages.push({ role: "user", content: results });
    }

    await admin.from("ai_usage").insert({ user_id: user.id, feature: "assistant", input_tokens: inTok, output_tokens: outTok });
    return json({ reply: reply || (proposals.length ? "Here's what I prepared. Please review and confirm." : "Sorry, I couldn't work that out. Could you rephrase?"), proposals });
  } catch (e) {
    const message = e instanceof Anthropic.APIError ? `AI service error (${e.status}).` : (e as Error).message;
    await admin.from("error_logs").insert({ source: "edge:assistant", message: String((e as Error).message ?? e).slice(0, 2000), user_id: user.id });
    return json({ error: message }, 500);
  }
});
