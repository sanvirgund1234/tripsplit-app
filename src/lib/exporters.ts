/** File exports that run entirely in the browser: a spreadsheet of expenses and a calendar of the itinerary. */
import type { Expense, ItineraryItem, Trip } from "./types";

export function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "trip";

function csvCell(v: string | number | null | undefined) {
  const s = v == null ? "" : String(v);
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function expensesCsv(trip: Trip, expenses: Expense[], name: (id: string | null | undefined) => string, category: (c: string) => string) {
  const memberIds = [...new Set(expenses.flatMap((e) => [...e.payers.map((p) => p.member_id), ...e.participants.map((p) => p.member_id)]))];
  const head = ["Date", "Description", "Category", `Amount (${trip.currency})`, "Original amount", "Exchange rate", "Paid by", "Split", "Notes",
    ...memberIds.map((id) => `${name(id)} share`)];
  const rows = [...expenses].sort((a, b) => a.expense_date.localeCompare(b.expense_date)).map((e) => [
    e.expense_date, e.description, category(e.category), (e.amount_cents / 100).toFixed(2),
    e.original_currency && e.original_amount_cents != null ? `${(e.original_amount_cents / 100).toFixed(2)} ${e.original_currency}` : "",
    e.fx_rate ?? "",
    e.payers.map((p) => `${name(p.member_id)} ${(p.amount_cents / 100).toFixed(2)}`).join("; "),
    e.split_type, e.notes ?? "",
    ...memberIds.map((id) => { const s = e.participants.find((p) => p.member_id === id); return s ? (s.share_cents / 100).toFixed(2) : ""; }),
  ]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export const csvFilename = (trip: Trip) => `${safeName(trip.name)}-expenses.csv`;

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const ymd = (iso: string) => iso.replace(/-/g, "");
function nextDay(iso: string) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
/** Fold long lines at 75 octets as the calendar format requires (approximated by characters). */
const fold = (line: string) => line.match(/.{1,73}/g)!.join("\r\n ");

export function itineraryIcs(trip: Trip, items: ItineraryItem[]) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TripSplit//Itinerary//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${icsText(trip.name)}`];
  lines.push("BEGIN:VEVENT", `UID:trip-${trip.id}@tripsplit`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(trip.start_date)}`,
    `DTEND;VALUE=DATE:${ymd(nextDay(trip.end_date))}`, `SUMMARY:${icsText(`${trip.name} (${trip.destination})`)}`, `LOCATION:${icsText(trip.destination)}`, "END:VEVENT");
  for (const i of items) {
    lines.push("BEGIN:VEVENT", `UID:${i.id}@tripsplit`, `DTSTAMP:${stamp}`);
    if (i.start_time) {
      const t = i.start_time.slice(0, 5).replace(":", "");
      const [h, m] = i.start_time.split(":").map(Number);
      const end = `${String(Math.min(23, h + 1)).padStart(2, "0")}${String(h + 1 > 23 ? 59 : m).padStart(2, "0")}`;
      // Floating local time: shows at the same clock time wherever the calendar is opened.
      lines.push(`DTSTART:${ymd(i.day)}T${t}00`, `DTEND:${ymd(i.day)}T${end}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd(i.day)}`, `DTEND;VALUE=DATE:${ymd(nextDay(i.day))}`);
    }
    lines.push(`SUMMARY:${icsText(i.title)}`);
    if (i.location) lines.push(`LOCATION:${icsText(i.location)}`);
    if (i.notes) lines.push(`DESCRIPTION:${icsText(i.notes)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export const icsFilename = (trip: Trip) => `${safeName(trip.name)}-itinerary.ics`;
