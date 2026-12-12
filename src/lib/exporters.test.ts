import { describe, expect, it } from "vitest";
import { expensesCsv, itineraryIcs } from "./exporters";
import type { Expense, ItineraryItem, Trip } from "./types";

const trip = { id: "t1", name: "Miami, baby", destination: "Miami Beach", start_date: "2027-03-01", end_date: "2027-03-04", currency: "USD" } as Trip;

describe("exporters", () => {
  it("writes a safe CSV with each person's share", () => {
    const e = { id: "e1", description: "=HYPERLINK(\"x\")", amount_cents: 3000, category: "food", expense_date: "2027-03-02", notes: 'said "hi"', split_type: "equal",
      payers: [{ member_id: "a", amount_cents: 3000 }], participants: [{ member_id: "a", share_cents: 1500 }, { member_id: "b", share_cents: 1500 }] } as unknown as Expense;
    const csv = expensesCsv(trip, [e], (id) => (id === "a" ? "Ana" : "Ben"), () => "Food");
    const [head, row] = csv.split("\r\n");
    expect(head).toContain('"Ana share","Ben share"');
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).toContain('"said ""hi"""');
    expect(row).toContain('"30.00"');
  });
  it("writes calendar events for timed and all-day plans", () => {
    const items = [
      { id: "i1", day: "2027-03-02", start_time: "19:30:00", title: "Dinner, then drinks", location: "Ocean Dr", notes: null },
      { id: "i2", day: "2027-03-03", start_time: null, title: "Beach day", location: null, notes: "Bring towels" },
    ] as ItineraryItem[];
    const ics = itineraryIcs(trip, items);
    expect(ics).toContain("DTSTART:20270302T193000");
    expect(ics).toContain("DTEND:20270302T203000");
    expect(ics).toContain("SUMMARY:Dinner\\, then drinks");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270303");
    expect(ics).toContain("DTEND;VALUE=DATE:20270305");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
  });
});
