/**
 * "Pay with …" links. These only open the payment app with the person and amount filled in.
 * TripSplit never sees the money. The person who gets paid still confirms receipt in TripSplit.
 */
export interface PayHandles { venmo?: string | null; cashapp?: string | null; paypal?: string | null }
export interface PayLink { app: "venmo" | "cashapp" | "paypal"; label: string; href: string; color: string }

const amountText = (cents: number) => (cents / 100).toFixed(2);

export function payLinks(h: PayHandles, cents: number, currency: string, note: string): PayLink[] {
  const out: PayLink[] = [];
  const amt = amountText(Math.max(0, cents));
  const n = encodeURIComponent(note.slice(0, 120));
  // Venmo is US-only (USD). Cash App works in the US and UK.
  if (h.venmo && currency === "USD")
    out.push({ app: "venmo", label: "Venmo", color: "#008CFF", href: `https://venmo.com/${encodeURIComponent(h.venmo)}?txn=pay&amount=${amt}&note=${n}` });
  if (h.cashapp && (currency === "USD" || currency === "GBP"))
    out.push({ app: "cashapp", label: "Cash App", color: "#00C244", href: `https://cash.app/$${encodeURIComponent(h.cashapp)}/${amt}` });
  if (h.paypal)
    out.push({ app: "paypal", label: "PayPal", color: "#003087", href: `https://paypal.me/${encodeURIComponent(h.paypal)}/${amt}${currency}` });
  return out;
}

/** Same cleanup the database does, so the form shows what will be saved. */
export function cleanHandle(app: PayLink["app"], v: string) {
  const t = v.trim();
  if (app === "venmo") return t.replace(/^@/, "");
  if (app === "cashapp") return t.replace(/^\$/, "");
  return t.replace(/^(https?:\/\/)?(www\.)?paypal\.me\//i, "");
}

export function handleError(app: PayLink["app"], v: string): string | null {
  if (!v) return null;
  if (app === "venmo" && !/^[A-Za-z0-9_-]{1,30}$/.test(v)) return "Venmo usernames use letters, numbers, - and _.";
  if (app === "cashapp" && !/^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(v)) return "A $Cashtag starts with a letter (up to 20 characters).";
  if (app === "paypal" && !/^[A-Za-z0-9]{1,30}$/.test(v)) return "Use the name from your paypal.me link (letters and numbers).";
  return null;
}
