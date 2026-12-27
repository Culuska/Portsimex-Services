import { describe, expect, it } from "vitest";
import { checkCheque, chequeMove, parseStatement, signedBookAmount, suggestMatch } from "./finance-tools-rules";

describe("cheques", () => {
  it("prepared -> signed -> issued -> cleared; cancelled only before issue", () => {
    expect(chequeMove("issue", "PREPARED")).toBeNull(); // must be signed first
    expect(chequeMove("sign", "PREPARED")).toBe("SIGNED");
    expect(chequeMove("issue", "SIGNED")).toBe("ISSUED");
    expect(chequeMove("clear", "ISSUED")).toBe("CLEARED");
    expect(chequeMove("cancel", "SIGNED")).toBe("CANCELLED");
    expect(chequeMove("cancel", "ISSUED")).toBeNull();
  });
  it("checks the cheque", () => {
    const ok = { chequeNumber: "000123", payee: "Omar Officer", amount: 150, chequeDate: "2027-01-10", purpose: "ER-2027-00001" };
    expect(checkCheque(ok)).toBeNull();
    expect(checkCheque({ ...ok, chequeNumber: "12 3" })).toMatch(/cheque number/);
    expect(checkCheque({ ...ok, amount: 0 })).toMatch(/amount/);
  });
});

describe("bank statements", () => {
  it("reads pasted lines with a header, both date styles and bank-style amounts", () => {
    const r = parseStatement('Date,Description,Amount,Ref\n2027-01-05,"Cheque 000123, Omar",-150.00,000123\n06/01/2027,Deposit Acuity,"1,200.50",TT88\n07/01/2027,Bank charges,(5.00),');
    expect("rows" in r && r.rows).toEqual([
      { date: "2027-01-05", description: "Cheque 000123, Omar", reference: "000123", amount: -150 },
      { date: "2027-01-06", description: "Deposit Acuity", reference: "TT88", amount: 1200.5 },
      { date: "2027-01-07", description: "Bank charges", reference: null, amount: -5 },
    ]);
    expect(parseStatement("2027-01-05,Fee,abc")).toEqual({ error: 'Line 1: the amount "abc" isn\'t an amount.' });
    expect(parseStatement("")).toHaveProperty("error");
  });
  it("suggests the same amount within a week, closest date; leaves ties to a person", () => {
    const book = [
      { id: "a", date: "2027-01-04", amount: -150, memo: "Staff advance" },
      { id: "b", date: "2027-01-20", amount: -150, memo: "Other" },
      { id: "c", date: "2027-01-06", amount: 1200.5, memo: "Payment" },
    ];
    expect(suggestMatch({ date: "2027-01-05", amount: -150 }, book)?.id).toBe("a");
    expect(suggestMatch({ date: "2027-01-05", amount: -151 }, book)).toBeNull();
    expect(suggestMatch({ date: "2027-01-12", amount: -150 }, book)).toBeNull(); // 8 days from both
    expect(suggestMatch({ date: "2027-01-05", amount: -150 }, [...book, { id: "d", date: "2027-01-06", amount: -150, memo: "tie" }])).toBeNull();
    expect(signedBookAmount("CREDIT", 150)).toBe(-150);
  });
});
