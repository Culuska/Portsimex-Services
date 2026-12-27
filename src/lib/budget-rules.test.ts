import { describe, expect, it } from "vitest";
import { alertLevel, budgetTone, committedOf, exceptionError, overBudgetBy, percentUsed, remainingOf } from "./budget-rules";

describe("job budgets", () => {
  it("counts costs and open advances, not pending requests", () => {
    const u = { budget: 1000, costs: 400.1, advances: 200.2, requested: 999 };
    expect(committedOf(u)).toBe(600.3);
    expect(remainingOf(u)).toBe(399.7);
    expect(remainingOf({ ...u, budget: null })).toBeNull();
  });
  it("alerts at 75, 90 and 100 percent", () => {
    expect(alertLevel(1000, 749.99)).toBe(0);
    expect(alertLevel(1000, 750)).toBe(75);
    expect(alertLevel(1000, 900)).toBe(90);
    expect(alertLevel(1000, 1000)).toBe(100);
    expect(alertLevel(1000, 1500)).toBe(100);
    expect(alertLevel(null, 5000)).toBe(0);
    expect(percentUsed(0, 1)).toBe(100);
    expect(budgetTone(1000, 1000.01)).toBe("over");
    expect(budgetTone(1000, 910)).toBe("warn");
    expect(budgetTone(null, 10)).toBe("none");
  });
  it("needs an authorized exception with a reason to go over", () => {
    expect(overBudgetBy(1000, 900, 100)).toBe(0);
    expect(overBudgetBy(1000, 900, 150.5)).toBe(50.5);
    expect(overBudgetBy(null, 900, 150)).toBe(0);
    expect(exceptionError(0, false, "")).toBeNull();
    expect(exceptionError(50.5, false, "urgent")).toMatch(/raise the budget, or someone who can authorize payments/);
    expect(exceptionError(50.5, true, "")).toMatch(/give the reason/);
    expect(exceptionError(50.5, true, "Extra storage days at port")).toBeNull();
  });
});
