import { describe, expect, it } from "vitest";
import { computeBalances, parseMoneyToCents, simplifyDebts, splitEqual, splitPercent, validateExpense } from "@shared/money.ts";

describe("splitEqual", () => {
  it("splits evenly and sums exactly", () => {
    expect(splitEqual(15000, 5)).toEqual([3000, 3000, 3000, 3000, 3000]);
    const s = splitEqual(1000, 3);
    expect(s).toEqual([334, 333, 333]);
    expect(s.reduce((a, b) => a + b)).toBe(1000);
  });
  it("handles tiny totals", () => {
    expect(splitEqual(1, 3)).toEqual([1, 0, 0]);
  });
});

describe("splitPercent", () => {
  it("uses largest remainder and sums exactly", () => {
    const s = splitPercent(10001, [50, 50]);
    expect(s.reduce((a, b) => a + b)).toBe(10001);
    const t = splitPercent(10000, [33.33, 33.33, 33.34]);
    expect(t.reduce((a, b) => a + b)).toBe(10000);
  });
  it("rejects percentages not adding to 100", () => {
    expect(() => splitPercent(100, [50, 40])).toThrow();
  });
});

describe("balances", () => {
  const members = ["sarah", "john", "me", "amy", "bo"];
  const hotel = {
    id: "e1", amount_cents: 15000,
    payers: [{ member_id: "sarah", amount_cents: 15000 }],
    participants: splitEqual(15000, 5).map((c, i) => ({ member_id: members[i], share_cents: c })),
  };
  it("Sarah paid $150 for 5 people -> she is owed $120", () => {
    const b = computeBalances(members, [hotel], []);
    expect(b.get("sarah")).toBe(12000);
    expect(b.get("john")).toBe(-3000);
    expect([...b.values()].reduce((a, v) => a + v, 0)).toBe(0);
  });
  it("ignores deleted expenses and unverified payments, never double counts", () => {
    const b = computeBalances(members, [hotel, { ...hotel, id: "e2", deleted_at: "2026-01-01" }], [
      { from_member_id: "john", to_member_id: "sarah", amount_cents: 3000, status: "succeeded" },
      { from_member_id: "amy", to_member_id: "sarah", amount_cents: 3000, status: "pending" },
      { from_member_id: "bo", to_member_id: "sarah", amount_cents: 3000, status: "awaiting_confirmation" },
    ]);
    expect(b.get("john")).toBe(0);
    expect(b.get("amy")).toBe(-3000);
    expect(b.get("sarah")).toBe(9000);
  });
  it("supports multiple payers and simplifies debts", () => {
    const dinner = {
      id: "e3", amount_cents: 9000,
      payers: [{ member_id: "me", amount_cents: 6000 }, { member_id: "john", amount_cents: 3000 }],
      participants: splitEqual(9000, 3).map((c, i) => ({ member_id: ["me", "john", "amy"][i], share_cents: c })),
    };
    const b = computeBalances(["me", "john", "amy"], [dinner], []);
    expect(b.get("me")).toBe(3000);
    expect(b.get("john")).toBe(0);
    expect(b.get("amy")).toBe(-3000);
    expect(simplifyDebts(b)).toEqual([{ from: "amy", to: "me", amount_cents: 3000 }]);
  });
  it("simplified debts settle every balance to zero", () => {
    const b = new Map([["a", 5000], ["b", -2000], ["c", -2500], ["d", 1000], ["e", -1500]]);
    const debts = simplifyDebts(b);
    const after = new Map(b);
    for (const d of debts) {
      after.set(d.from, after.get(d.from)! + d.amount_cents);
      after.set(d.to, after.get(d.to)! - d.amount_cents);
    }
    expect([...after.values()].every((v) => v === 0)).toBe(true);
  });
});

describe("parseMoneyToCents", () => {
  it("parses common formats", () => {
    expect(parseMoneyToCents("12")).toBe(1200);
    expect(parseMoneyToCents("12.5")).toBe(1250);
    expect(parseMoneyToCents("$1,234.56")).toBe(123456);
    expect(parseMoneyToCents("0.1")).toBe(10);
    expect(parseMoneyToCents("abc")).toBeNull();
    expect(parseMoneyToCents("1.234")).toBeNull();
  });
});

describe("validateExpense", () => {
  it("matches database rules", () => {
    expect(validateExpense(1000, "exact", [{ member_id: "a", amount_cents: 1000 }], [{ member_id: "b", share_cents: 1000 }])).toEqual([]);
    expect(validateExpense(1000, "exact", [{ member_id: "a", amount_cents: 900 }], [{ member_id: "b", share_cents: 1000 }]).length).toBe(1);
    expect(validateExpense(1000, "equal", [{ member_id: "a", amount_cents: 1000 }], [
      { member_id: "a", share_cents: 700 }, { member_id: "b", share_cents: 300 }]).length).toBe(1);
  });
});
