/**
 * Exchange rates from the European Central Bank via Frankfurter (free, no key).
 * Rates are published on working days; for weekends or future dates we use the latest available.
 */
export const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "MXN", "JPY", "CHF", "INR", "SGD", "NZD", "AED",
  "BRL", "CNY", "HKD", "KRW", "THB", "IDR", "PHP", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "TRY", "ZAR", "ILS", "ISK", "RON", "MYR"];

const cache = new Map<string, { rate: number; date: string }>();

export async function getRate(from: string, to: string, date: string, signal?: AbortSignal): Promise<{ rate: number; date: string }> {
  if (from === to) return { rate: 1, date };
  const today = new Date().toISOString().slice(0, 10);
  const when = date && date < today ? date : "latest";
  const key = `${from}-${to}-${when}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const res = await fetch(`https://api.frankfurter.dev/v1/${when}?base=${from}&symbols=${to}`, { signal });
  if (res.status === 404 || res.status === 422) throw new Error(`No published rate for ${from} → ${to}. Enter the rate yourself.`);
  if (!res.ok) throw new Error("Couldn't get today's exchange rate. Enter the rate yourself.");
  const json = (await res.json()) as { date: string; rates: Record<string, number> };
  const rate = json.rates?.[to];
  if (!rate) throw new Error(`No published rate for ${from} → ${to}. Enter the rate yourself.`);
  const out = { rate, date: json.date };
  cache.set(key, out);
  return out;
}

/** Converts minor units (cents) at a rate, rounding to the nearest cent. */
export function convertCents(cents: number, rate: number) {
  return Math.round(cents * rate);
}
