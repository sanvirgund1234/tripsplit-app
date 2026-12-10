// Pure money helpers shared by the web app and the Supabase edge functions.
// All amounts are integer cents. Never use floating point for stored values.

export type SplitType = "equal" | "exact" | "percent";

export interface PayerInput { member_id: string; amount_cents: number }
export interface ParticipantInput { member_id: string; share_cents: number; percent?: number | null }

export interface ExpenseLike {
  id: string;
  amount_cents: number;
  deleted_at?: string | null;
  payers: PayerInput[];
  participants: ParticipantInput[];
}

export interface PaymentLike {
  from_member_id: string;
  to_member_id: string;
  amount_cents: number;
  status: string;
}

export interface Debt { from: string; to: string; amount_cents: number }

/** Split `total` into `n` integer shares that differ by at most one cent and sum exactly to `total`. */
export function splitEqual(total: number, n: number): number[] {
  if (!Number.isInteger(total) || total < 0) throw new Error("Total must be a non-negative whole number of cents");
  if (!Number.isInteger(n) || n <= 0) throw new Error("Need at least one person");
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < remainder ? 1 : 0));
}

/** Split by percentages (must total 100) using the largest-remainder method so shares sum exactly to `total`. */
export function splitPercent(total: number, percents: number[]): number[] {
  const sum = percents.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 100) > 0.01) throw new Error("Percentages must add up to 100");
  if (percents.some((p) => p < 0)) throw new Error("Percentages cannot be negative");
  const raw = percents.map((p) => (total * p) / 100);
  const floors = raw.map(Math.floor);
  let leftover = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (leftover <= 0) break;
    floors[i] += 1;
    leftover -= 1;
  }
  return floors;
}

/** Validate an expense the same way the database does, returning a list of human readable problems. */
export function validateExpense(
  amount_cents: number,
  split_type: SplitType,
  payers: PayerInput[],
  participants: ParticipantInput[],
): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(amount_cents) || amount_cents <= 0) errors.push("Amount must be greater than zero.");
  if (payers.length === 0) errors.push("Choose who paid.");
  if (participants.length === 0) errors.push("Choose who is sharing the cost.");
  const paid = payers.reduce((a, p) => a + p.amount_cents, 0);
  const shares = participants.reduce((a, p) => a + p.share_cents, 0);
  if (payers.some((p) => !Number.isInteger(p.amount_cents) || p.amount_cents <= 0)) errors.push("Each payer amount must be greater than zero.");
  if (participants.some((p) => !Number.isInteger(p.share_cents) || p.share_cents < 0)) errors.push("Shares cannot be negative.");
  if (payers.length && paid !== amount_cents) errors.push(`Amounts paid add up to ${paid / 100}, not ${amount_cents / 100}.`);
  if (participants.length && shares !== amount_cents) errors.push(`Shares add up to ${shares / 100}, not ${amount_cents / 100}.`);
  if (new Set(payers.map((p) => p.member_id)).size !== payers.length) errors.push("Each payer can only be listed once.");
  if (new Set(participants.map((p) => p.member_id)).size !== participants.length) errors.push("Each person can only be listed once.");
  if (split_type === "equal" && participants.length) {
    const s = participants.map((p) => p.share_cents);
    if (Math.max(...s) - Math.min(...s) > 1) errors.push("Equal shares must differ by at most one cent.");
  }
  if (split_type === "percent") {
    const pct = participants.reduce((a, p) => a + (p.percent ?? 0), 0);
    if (Math.abs(pct - 100) > 0.01) errors.push("Percentages must add up to 100.");
  }
  return errors;
}

/**
 * Net balance per member. Positive = the group owes them money. Negative = they owe the group.
 * Deleted expenses are ignored. Only VERIFIED (succeeded) payments count.
 * Every expense adds exactly +paid and -share for each person, so the sum of all balances is always zero.
 */
export function computeBalances(memberIds: string[], expenses: ExpenseLike[], payments: PaymentLike[]): Map<string, number> {
  const bal = new Map<string, number>(memberIds.map((id) => [id, 0]));
  const add = (id: string, cents: number) => bal.set(id, (bal.get(id) ?? 0) + cents);
  for (const e of expenses) {
    if (e.deleted_at) continue;
    for (const p of e.payers) add(p.member_id, p.amount_cents);
    for (const p of e.participants) add(p.member_id, -p.share_cents);
  }
  for (const p of payments) {
    if (p.status !== "succeeded") continue;
    add(p.from_member_id, p.amount_cents);   // paying reduces what you owe
    add(p.to_member_id, -p.amount_cents);    // receiving reduces what you are owed
  }
  return bal;
}

/** Turn balances into the smallest practical set of "A pays B" transfers (greedy largest-first). */
export function simplifyDebts(balances: Map<string, number>): Debt[] {
  const creditors = [...balances].filter(([, v]) => v > 0).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v || a.id.localeCompare(b.id));
  const debtors = [...balances].filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v })).sort((a, b) => b.v - a.v || a.id.localeCompare(b.id));
  const debts: Debt[] = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].v, creditors[j].v);
    if (amount > 0) debts.push({ from: debtors[i].id, to: creditors[j].id, amount_cents: amount });
    debtors[i].v -= amount;
    creditors[j].v -= amount;
    if (debtors[i].v === 0) i++;
    if (creditors[j].v === 0) j++;
  }
  return debts;
}

/** Parse user input such as "12", "12.5", "$1,234.56" into cents. Returns null if invalid. */
export function parseMoneyToCents(input: string | number): number | null {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    return Math.round(input * 100);
  }
  const cleaned = input.replace(/[\s,$€£]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  return parseInt(whole, 10) * 100 + parseInt((frac + "00").slice(0, 2), 10);
}

export function formatMoney(cents: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

export const CATEGORIES = [
  { id: "food", label: "Food & dining" },
  { id: "lodging", label: "Lodging" },
  { id: "transport", label: "Transportation" },
  { id: "activities", label: "Activities" },
  { id: "groceries", label: "Groceries" },
  { id: "drinks", label: "Drinks & nightlife" },
  { id: "shopping", label: "Shopping" },
  { id: "fees", label: "Fees & tickets" },
  { id: "other", label: "Other" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
