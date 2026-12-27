import { describe, expect, it } from "vitest";
import { advanceBalance, canTake, checkRequestLines, checkSpent, isOpen, settlementOf } from "./expense-request-rules";

const line = (amount: number, extra = {}) => ({ description: "Port fee", amount, categoryName: "Port charges", billingType: "BILLABLE" as const, markupAmount: 0, ...extra });

describe("expense request steps", () => {
  it("follows request -> approve -> pay -> receive -> spend -> verify -> close", () => {
    expect(canTake("approve", "SUBMITTED")).toBe(true);
    expect(canTake("pay", "SUBMITTED")).toBe(false); // Finance can't pay an unapproved request
    expect(canTake("pay", "APPROVED")).toBe(true);
    expect(canTake("pay", "PAID")).toBe(false); // no double payment
    expect(canTake("receive", "PAID")).toBe(true);
    expect(canTake("submitSpent", "PAID")).toBe(false); // confirm receipt first
    expect(canTake("verify", "SPENT_SUBMITTED")).toBe(true);
    expect(canTake("close", "VERIFIED")).toBe(true);
    expect(canTake("cancel", "APPROVED")).toBe(false);
    expect(canTake("resubmit", "RETURNED")).toBe(true);
  });
  it("open requests block the Finance handover", () => {
    expect(isOpen("PAID")).toBe(true);
    expect(isOpen("CLOSED")).toBe(false);
    expect(isOpen("REJECTED")).toBe(false);
  });
});

describe("expense request maths", () => {
  it("checks lines and totals them in cents", () => {
    expect(checkRequestLines([line(10.1), line(20.2)])).toEqual({ total: 30.3 });
    expect(checkRequestLines([])).toHaveProperty("error");
    expect(checkRequestLines([line(0)])).toEqual({ error: "Line 1: enter an amount above zero." });
    expect(checkRequestLines([line(5, { markupAmount: 2 })])).toHaveProperty("error");
    expect(checkRequestLines([line(5, { billingType: "BILLABLE_WITH_MARKUP", markupAmount: 2 })])).toEqual({ total: 5 });
  });
  it("needs actuals and receipts", () => {
    expect(checkSpent([{ actual: 40, hasReceipt: true }, { actual: 0, hasReceipt: false }])).toEqual({ spent: 40 });
    expect(checkSpent([{ actual: 40, hasReceipt: false }])).toEqual({ error: "Line 1: attach the receipt." });
    expect(checkSpent([{ actual: null, hasReceipt: true }])).toHaveProperty("error");
  });
  it("settles returned and overspent money; advances are not costs until verified", () => {
    expect(settlementOf(100, 92.5)).toBe(7.5);
    expect(settlementOf(100, 110)).toBe(-10);
    expect(advanceBalance({ status: "PAID", amount: 100, spent: null })).toBe(100);
    expect(advanceBalance({ status: "VERIFIED", amount: 100, spent: 92.5 })).toBe(7.5);
    expect(advanceBalance({ status: "CLOSED", amount: 100, spent: 92.5 })).toBe(0);
    expect(advanceBalance({ status: "APPROVED", amount: 100, spent: null })).toBe(0);
  });
});
