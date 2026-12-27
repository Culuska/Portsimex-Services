import { describe, expect, it } from "vitest";
import { checkRate, discountedLines, isRateActive, pricingBlock, quoteLocked, quoteMove, quoteTotal, ratesOverlap } from "./agreement-rules";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const key = (from: string, to: string | null, extra = {}) => ({ serviceId: "s1", description: "Port handling", unit: "per container", currency: "USD", effectiveFrom: d(from), effectiveTo: to ? d(to) : null, ...extra });

describe("rate cards", () => {
  it("is active only when approved and within its dates", () => {
    const r = { status: "APPROVED", effectiveFrom: d("2027-01-01"), effectiveTo: d("2027-12-31") };
    expect(isRateActive(r, d("2027-06-01"))).toBe(true);
    expect(isRateActive(r, d("2026-12-31"))).toBe(false);
    expect(isRateActive(r, d("2028-01-01"))).toBe(false);
    expect(isRateActive({ ...r, status: "PENDING" }, d("2027-06-01"))).toBe(false);
    expect(isRateActive({ ...r, effectiveTo: null }, d("2030-01-01"))).toBe(true);
  });
  it("finds overlapping rates for the same thing only", () => {
    expect(ratesOverlap(key("2027-01-01", "2027-06-30"), key("2027-06-01", null))).toBe(true);
    expect(ratesOverlap(key("2027-01-01", "2027-06-30"), key("2027-07-01", null))).toBe(false);
    expect(ratesOverlap(key("2027-01-01", null), key("2027-03-01", null, { unit: "per shipment" }))).toBe(false);
    expect(ratesOverlap(key("2027-01-01", null), key("2027-03-01", null, { description: " port HANDLING " }))).toBe(true);
  });
  it("checks the rate fields", () => {
    const ok = { description: "Handling", unit: "per container", currency: "USD", price: 120, effectiveFrom: "2027-01-01", effectiveTo: "" };
    expect(checkRate(ok)).toBeNull();
    expect(checkRate({ ...ok, currency: "usd" })).toMatch(/3-letter/);
    expect(checkRate({ ...ok, effectiveTo: "2026-01-01" })).toMatch(/ends before/);
  });
});

describe("quotations", () => {
  it("moves through draft, sent, accepted -- and accepted is locked", () => {
    expect(quoteMove("send", "DRAFT")).toBe("SENT");
    expect(quoteMove("accept", "SENT")).toBe("ACCEPTED");
    expect(quoteMove("send", "ACCEPTED")).toBeNull();
    expect(quoteMove("reject", "ACCEPTED")).toBeNull();
    expect(quoteLocked("ACCEPTED")).toBe(true);
    expect(quoteLocked("SENT")).toBe(false);
  });
  it("needs Finance approval for prices below the agreed rate", () => {
    const lines = [
      { description: "Handling", unitPrice: 100, agreedPrice: 120 },
      { description: "Transport", unitPrice: 300, agreedPrice: 300 },
      { description: "Extra", unitPrice: 50, agreedPrice: null },
    ];
    expect(discountedLines(lines).map((l) => l.description)).toEqual(["Handling"]);
    expect(pricingBlock(lines, false)).toMatch(/1 line is below the customer's agreed rate \(Handling\)/);
    expect(pricingBlock(lines, true)).toBeNull();
  });
  it("counts approved variations only", () => {
    expect(
      quoteTotal([
        { quantity: 2, unitPrice: 100.1, variationStatus: null },
        { quantity: 1, unitPrice: 50, variationStatus: "APPROVED" },
        { quantity: 1, unitPrice: 999, variationStatus: "PENDING" },
        { quantity: 1, unitPrice: 999, variationStatus: "REJECTED" },
      ]),
    ).toBe(250.2);
  });
});
