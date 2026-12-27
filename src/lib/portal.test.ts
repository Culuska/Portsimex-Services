import { describe, expect, it } from "vitest";
import { customerStep } from "./portal-rules";

describe("customer portal", () => {
  it("hides internal bookkeeping steps, keeps the work and ministry steps", () => {
    expect(customerStep("Cost reconciliation")).toBe(false);
    expect(customerStep("Billing")).toBe(false);
    expect(customerStep("Ministry of Finance review")).toBe(true);
    expect(customerStep("Delivered to client")).toBe(true);
    expect(customerStep("Customs clearance")).toBe(true);
  });
});
