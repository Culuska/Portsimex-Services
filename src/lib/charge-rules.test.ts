import { describe, expect, it } from "vitest";
import { chargeGroupsFor, chargePricing, DEFAULT_CHARGES } from "./charge-rules";

describe("charge pricing", () => {
  it("adds a markup percent", () => {
    expect(chargePricing(200, { markupPercent: 10, fixedPrice: null })).toEqual({ billingType: "BILLABLE_WITH_MARKUP", markup: 20, price: 220 });
  });
  it("a fixed customer price wins over the markup", () => {
    expect(chargePricing(150, { markupPercent: 10, fixedPrice: 250 })).toEqual({ billingType: "BILLABLE_WITH_MARKUP", markup: 100, price: 250 });
  });
  it("re-charges at cost when there's no markup, or the fixed price is below cost", () => {
    expect(chargePricing(300, { markupPercent: null, fixedPrice: null })).toEqual({ billingType: "BILLABLE", markup: 0, price: 300 });
    expect(chargePricing(300, { markupPercent: null, fixedPrice: 200 })).toEqual({ billingType: "BILLABLE", markup: 0, price: 300 });
  });
  it("rounds to cents", () => {
    expect(chargePricing(33.33, { markupPercent: 7.5, fixedPrice: null }).markup).toBe(2.5);
  });
});

describe("charge catalog", () => {
  it("has unique codes and ARIMAS / ALPERAK as providers", () => {
    expect(new Set(DEFAULT_CHARGES.map((c) => c.code)).size).toBe(DEFAULT_CHARGES.length);
    expect(DEFAULT_CHARGES.some((c) => c.provider === "ARIMAS" && c.group === "AIRPORT")).toBe(true);
    expect(DEFAULT_CHARGES.some((c) => c.provider === "ALPERAK" && c.group === "SEAPORT")).toBe(true);
    expect(DEFAULT_CHARGES.find((c) => c.code === "CUS_DUTY")?.markupPercent).toBeUndefined();
  });
  it("offers the route's charges first", () => {
    expect(chargeGroupsFor("AIR", true)[0]).toBe("AIRPORT");
    expect(chargeGroupsFor("SEA", true)).not.toContain("AIRPORT");
    expect(chargeGroupsFor(null, false)).not.toContain("SEAPORT");
  });
});
