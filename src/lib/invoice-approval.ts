// Big invoices need a second manager's approval before they are issued.
// Pure module. The threshold is set in Settings; empty = no approval step.

export type ApprovalState = "NOT_NEEDED" | "NEEDED" | "REQUESTED" | "APPROVED";

export function needsInvoiceApproval(total: number, threshold: number | null): boolean {
  return threshold !== null && threshold > 0 && total > threshold + 0.005;
}

export function invoiceApprovalState(inv: { total: number; approvalRequestedAt: Date | null; approvedAt: Date | null }, threshold: number | null): ApprovalState {
  if (!needsInvoiceApproval(inv.total, threshold)) return "NOT_NEEDED";
  if (inv.approvedAt) return "APPROVED";
  if (inv.approvalRequestedAt) return "REQUESTED";
  return "NEEDED";
}

/** Why this user can't approve, or null. The requester can't approve their own invoice (except the Super Admin). */
export function approverError(user: { id: string; superAdmin: boolean; canAuthorize: boolean }, requestedById: string | null): string | null {
  if (!user.canAuthorize) return "Only a manager who can authorize payments can approve invoices.";
  if (requestedById === user.id && !user.superAdmin) return "You asked for this approval -- another manager must approve it.";
  return null;
}

/** Changing a draft's lines or amounts clears its approval. */
export const CLEAR_INVOICE_APPROVAL = { approvalRequestedAt: null, approvalRequestedById: null, approvedAt: null, approvedById: null } as const;
