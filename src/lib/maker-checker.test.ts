import { describe, expect, it } from "vitest";
import { makerCheckerError } from "./maker-checker";

describe("maker-checker", () => {
  it("blocks the maker, allows anyone else and old records without a maker", () => {
    expect(makerCheckerError("u1", "u1", "approve")).toMatch(/another manager has to approve/);
    expect(makerCheckerError("u1", "u1", "pay")).toMatch(/someone else in Finance/);
    expect(makerCheckerError("u1", "u1", "verify")).toMatch(/verify the receipts/);
    expect(makerCheckerError("u2", "u1", "approve")).toBeNull();
    expect(makerCheckerError("u1", null, "approve")).toBeNull();
  });
});
