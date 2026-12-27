// Expense requests (money for a job, paid to the officer as a staff
// advance): the steps, who may take each one, and the settlement maths.
// Pure functions, unit tested; the server actions call these.

export type RequestStatus = "SUBMITTED" | "RETURNED" | "APPROVED" | "REJECTED" | "CANCELLED" | "PAID" | "RECEIVED" | "SPENT_SUBMITTED" | "VERIFIED" | "CLOSED";

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  SUBMITTED: "Waiting for approval",
  RETURNED: "Returned to the officer",
  APPROVED: "Approved -- waiting for payment",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  PAID: "Paid -- officer to confirm receipt",
  RECEIVED: "Money received -- record what was spent",
  SPENT_SUBMITTED: "Receipts sent -- waiting for verification",
  VERIFIED: "Verified -- Finance to settle the difference",
  CLOSED: "Closed",
};

export type Step = "resubmit" | "cancel" | "approve" | "return" | "reject" | "pay" | "receive" | "submitSpent" | "verify" | "sendBack" | "close";

const FROM: Record<Step, RequestStatus[]> = {
  resubmit: ["RETURNED"],
  cancel: ["SUBMITTED", "RETURNED"],
  approve: ["SUBMITTED"],
  return: ["SUBMITTED"],
  reject: ["SUBMITTED"],
  pay: ["APPROVED"],
  receive: ["PAID"],
  submitSpent: ["RECEIVED"],
  verify: ["SPENT_SUBMITTED"],
  // Receipts sent back to the officer to correct.
  sendBack: ["SPENT_SUBMITTED"],
  close: ["VERIFIED"],
};

export function canTake(step: Step, status: RequestStatus): boolean {
  return FROM[step].includes(status);
}

/** Open = money or paperwork still outstanding; blocks sending the job to Finance. */
export function isOpen(status: RequestStatus): boolean {
  return !["REJECTED", "CANCELLED", "CLOSED"].includes(status);
}

/** Money still with the officer (paid out, not yet covered by verified receipts or returned). */
export function holdsAdvance(status: RequestStatus): boolean {
  return ["PAID", "RECEIVED", "SPENT_SUBMITTED", "VERIFIED"].includes(status);
}

const cents = (n: number) => Math.round(n * 100);

export type DraftLine = { description: string; amount: number; categoryName: string; billingType: "NON_BILLABLE" | "BILLABLE" | "BILLABLE_WITH_MARKUP"; markupAmount: number };

/** Checks the lines of a new or corrected request; returns the total or an error. */
export function checkRequestLines(lines: DraftLine[]): { total: number } | { error: string } {
  if (lines.length === 0) return { error: "Add at least one line with a description and an amount." };
  if (lines.length > 30) return { error: "A request can have at most 30 lines." };
  for (const [i, l] of lines.entries()) {
    if (!l.description.trim()) return { error: `Line ${i + 1}: describe what the money is for.` };
    if (!(l.amount > 0) || l.amount > 10_000_000) return { error: `Line ${i + 1}: enter an amount above zero.` };
    if (!l.categoryName.trim()) return { error: `Line ${i + 1}: choose a category.` };
    if (l.markupAmount < 0) return { error: `Line ${i + 1}: the markup can't be negative.` };
    if (l.billingType !== "BILLABLE_WITH_MARKUP" && l.markupAmount > 0) return { error: `Line ${i + 1}: a markup is only for "re-charged with markup" lines.` };
  }
  return { total: cents(lines.reduce((s, l) => s + l.amount, 0)) / 100 };
}

/**
 * What the officer actually spent, line by line. A line not spent at all
 * is 0. Each spent line needs its receipt (already stored or uploaded now).
 */
export function checkSpent(lines: { actual: number | null; hasReceipt: boolean }[]): { spent: number } | { error: string } {
  for (const [i, l] of lines.entries()) {
    if (l.actual === null || !Number.isFinite(l.actual) || l.actual < 0) return { error: `Line ${i + 1}: enter what was actually spent (0 if nothing).` };
    if (l.actual > 0 && !l.hasReceipt) return { error: `Line ${i + 1}: attach the receipt.` };
  }
  return { spent: cents(lines.reduce((s, l) => s + (l.actual ?? 0), 0)) / 100 };
}

/**
 * Paid out minus spent. Positive: the officer returns the difference.
 * Negative: the company owes the officer (overspent). Zero: nothing to settle.
 */
export function settlementOf(paid: number, spent: number): number {
  return (cents(paid) - cents(spent)) / 100;
}

/** What the officer still holds: the advance until the request is closed. */
export function advanceBalance(r: { status: RequestStatus; amount: number; spent: number | null }): number {
  if (!holdsAdvance(r.status)) return 0;
  if (r.status === "VERIFIED") return settlementOf(r.amount, r.spent ?? 0);
  return r.amount;
}
