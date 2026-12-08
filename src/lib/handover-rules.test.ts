import { describe, expect, it } from "vitest";
import {
  canInvoice,
  canReopen,
  canSubmit,
  chargesLocked,
  financeStageOf,
  handoverBlocker,
  handoverChecklist,
  parseServiceCharges,
  readServiceCharges,
  type ChecklistInput,
} from "./handover-rules";

const ready: ChecklistInput = {
  jobStatus: "COMPLETED",
  serviceCategory: "LOGISTICS",
  isExemption: false,
  freight: true,
  missingDocs: 0,
  missingOutput: 0,
  costsAwaitingApproval: 0,
  paidCostsWithoutReceipt: 0,
  costCount: 2,
};

describe("handover checklist", () => {
  it("blocks until the job is completed with documents in", () => {
    const items = handoverChecklist({ ...ready, jobStatus: "IN_PROGRESS", missingDocs: 2 });
    const msg = handoverBlocker(items, ["charges_complete", "release"]);
    expect(msg).toMatch(/marked completed/);
    expect(msg).toMatch(/2 still missing/);
  });

  it("needs the service-specific ticks", () => {
    const items = handoverChecklist(ready);
    expect(handoverBlocker(items, ["charges_complete"])).toMatch(/Cargo released/);
    expect(handoverBlocker(items, ["charges_complete", "release"])).toBeNull();
  });

  it("missing receipts warn but don't block", () => {
    const items = handoverChecklist({ ...ready, paidCostsWithoutReceipt: 3 });
    expect(items.find((i) => i.key === "receipts")?.ok).toBe(false);
    expect(handoverBlocker(items, ["charges_complete", "release"])).toBeNull();
  });

  it("costs awaiting approval block", () => {
    const items = handoverChecklist({ ...ready, costsAwaitingApproval: 1 });
    expect(handoverBlocker(items, ["charges_complete", "release"])).toMatch(/approval/);
  });

  it("adds the exemption and top-up confirmations", () => {
    expect(handoverChecklist({ ...ready, freight: false, isExemption: true, serviceCategory: "GOVERNMENT_TAX" }).map((i) => i.key)).toContain("exemption_letter");
    expect(handoverChecklist({ ...ready, freight: false, serviceCategory: "COMMUNICATION" }).map((i) => i.key)).toContain("topups");
  });
});

describe("handover states", () => {
  it("locks charges while Finance holds the file", () => {
    expect(chargesLocked("NOT_SUBMITTED")).toBe(false);
    expect(chargesLocked("RETURNED")).toBe(false);
    for (const s of ["PENDING_REVIEW", "UNDER_REVIEW", "ACCEPTED", "AMENDMENT_REQUESTED", "FINANCIALLY_CLOSED"] as const) expect(chargesLocked(s)).toBe(true);
  });

  it("only accepted jobs can be invoiced; only unsent or returned jobs submitted or reopened", () => {
    expect(canInvoice("ACCEPTED")).toBe(true);
    expect(canInvoice("UNDER_REVIEW")).toBe(false);
    expect(canSubmit("RETURNED")).toBe(true);
    expect(canSubmit("ACCEPTED")).toBe(false);
    expect(canReopen("ACCEPTED")).toBe(false);
    expect(canReopen("NOT_SUBMITTED")).toBe(true);
  });

  it("places the job on the five plain steps", () => {
    const base = { invoiced: 0, outstanding: 0, unbilled: 0, draftLines: 0 };
    expect(financeStageOf({ ...base, financeStatus: "RETURNED" })).toBe(0);
    expect(financeStageOf({ ...base, financeStatus: "UNDER_REVIEW" })).toBe(1);
    expect(financeStageOf({ ...base, financeStatus: "ACCEPTED" })).toBe(2);
    expect(financeStageOf({ ...base, financeStatus: "ACCEPTED", invoiced: 100, outstanding: 40 })).toBe(3);
    expect(financeStageOf({ ...base, financeStatus: "ACCEPTED", invoiced: 100 })).toBe(4);
    expect(financeStageOf({ ...base, financeStatus: "FINANCIALLY_CLOSED" })).toBe(5);
  });
});

describe("service charges", () => {
  it("pairs rows and skips blanks", () => {
    expect(parseServiceCharges(["Clearance fee", "", "Handling"], ["500", "", "120.456"])).toEqual({
      charges: [
        { description: "Clearance fee", amount: 500 },
        { description: "Handling", amount: 120.46 },
      ],
    });
  });
  it("rejects bad rows", () => {
    expect(parseServiceCharges(["Fee"], ["0"])).toHaveProperty("error");
    expect(parseServiceCharges([""], ["50"])).toHaveProperty("error");
  });
  it("reads stored charges defensively", () => {
    expect(readServiceCharges([{ description: "A", amount: "10" }, { bad: true }, null])).toEqual([{ description: "A", amount: 10 }]);
    expect(readServiceCharges("x")).toEqual([]);
  });
});
