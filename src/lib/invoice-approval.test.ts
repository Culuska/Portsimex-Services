import { describe, expect, it } from "vitest";
import { approverError, invoiceApprovalState, needsInvoiceApproval } from "./invoice-approval";

describe("invoice approval", () => {
  it("is needed only above the threshold, and off when no threshold is set", () => {
    expect(needsInvoiceApproval(5000, null)).toBe(false);
    expect(needsInvoiceApproval(5000, 5000)).toBe(false);
    expect(needsInvoiceApproval(5000.01, 5000)).toBe(true);
  });
  it("moves needed -> requested -> approved", () => {
    const t = new Date();
    expect(invoiceApprovalState({ total: 9000, approvalRequestedAt: null, approvedAt: null }, 5000)).toBe("NEEDED");
    expect(invoiceApprovalState({ total: 9000, approvalRequestedAt: t, approvedAt: null }, 5000)).toBe("REQUESTED");
    expect(invoiceApprovalState({ total: 9000, approvalRequestedAt: t, approvedAt: t }, 5000)).toBe("APPROVED");
    expect(invoiceApprovalState({ total: 100, approvalRequestedAt: null, approvedAt: null }, 5000)).toBe("NOT_NEEDED");
  });
  it("needs a different manager who can authorize payments", () => {
    expect(approverError({ id: "a", superAdmin: false, canAuthorize: false }, "b")).toMatch(/authorize/);
    expect(approverError({ id: "a", superAdmin: false, canAuthorize: true }, "a")).toMatch(/another manager/);
    expect(approverError({ id: "a", superAdmin: true, canAuthorize: true }, "a")).toBeNull();
    expect(approverError({ id: "a", superAdmin: false, canAuthorize: true }, "b")).toBeNull();
  });
});
