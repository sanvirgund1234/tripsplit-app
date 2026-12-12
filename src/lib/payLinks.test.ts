import { describe, expect, it } from "vitest";
import { cleanHandle, handleError, payLinks } from "./payLinks";

describe("payLinks", () => {
  it("builds links with the amount filled in", () => {
    const l = payLinks({ venmo: "sam-k", cashapp: "samk", paypal: "samk" }, 4250, "USD", "Miami trip");
    expect(l.map((x) => x.app)).toEqual(["venmo", "cashapp", "paypal"]);
    expect(l[0].href).toBe("https://venmo.com/sam-k?txn=pay&amount=42.50&note=Miami%20trip");
    expect(l[1].href).toBe("https://cash.app/$samk/42.50");
    expect(l[2].href).toBe("https://paypal.me/samk/42.50USD");
  });
  it("skips Venmo and Cash App outside their currencies", () => {
    expect(payLinks({ venmo: "a", cashapp: "a", paypal: "a" }, 100, "EUR", "").map((x) => x.app)).toEqual(["paypal"]);
  });
  it("cleans and checks handles", () => {
    expect(cleanHandle("venmo", " @sam ")).toBe("sam");
    expect(cleanHandle("cashapp", "$sam")).toBe("sam");
    expect(cleanHandle("paypal", "https://www.paypal.me/Sam123")).toBe("Sam123");
    expect(handleError("cashapp", "1abc")).not.toBeNull();
    expect(handleError("venmo", "ok_name-1")).toBeNull();
  });
});
