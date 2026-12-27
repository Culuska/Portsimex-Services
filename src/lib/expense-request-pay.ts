// Paying an approved expense request (as a staff advance): every check in
// one place, used by "Record payment" and by issuing a cheque for it.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/session";
import { audit } from "@/lib/audit";
import { getSettings } from "@/lib/settings";
import { hasPermission } from "@/lib/permission-catalog";
import { checkPaymentAuthorization } from "@/lib/finance-rules";
import { makerCheckerError } from "@/lib/maker-checker";
import { notify } from "@/lib/handover";
import { postStaffAdvance } from "@/lib/ledger";
import { budgetUse } from "@/lib/budget";
import { committedOf, exceptionError, overBudgetBy } from "@/lib/budget-rules";

export const PAY_METHODS = ["BANK_TRANSFER", "CASH", "CHECK", "CARD", "MOBILE_MONEY", "OTHER"] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export type PayInput = { paidFromId: string | null; paymentMethod: PayMethod | null; reference: string | null; overBudgetReason: string };

type Exception = { overBudgetApprovedById: string; overBudgetApprovedAt: Date; overBudgetReason: string };
export type ReadyPayment = {
  request: { id: string; requestNumber: string; amount: number; jobId: string; jobNumber: string; requestedById: string };
  paidFromId: string;
  paymentMethod: PayMethod;
  reference: string | null;
  exception: Exception | null;
  over: number;
};

/** Checks that `user` may pay this request now; returns what to record, or an error. */
export async function preparePayment(user: CurrentUser, requestId: string, input: PayInput): Promise<ReadyPayment | { error: string }> {
  if (!hasPermission(user.grant, "expenses.pay")) return { error: "You can't pay expense requests." };
  const r = await prisma.expenseRequest.findUniqueOrThrow({ where: { id: requestId }, include: { job: { select: { jobNumber: true } } } });
  if (r.status !== "APPROVED") return { error: `This request is ${r.status.toLowerCase().replace(/_/g, " ")} -- only an approved request can be paid.` };
  const self = makerCheckerError(user.id, r.requestedById, "pay");
  if (self) return { error: self };
  const settings = await getSettings();
  const auth = checkPaymentAuthorization(Number(r.amount), settings.paymentAuthorizationThreshold, hasPermission(user.grant, "payments.authorize"));
  if (auth) return { error: auth };
  if (!input.paidFromId || !input.paymentMethod) return { error: "Choose the cash box or bank account and how it was paid." };
  // Re-checked at payment: the budget may have been lowered, or other money
  // committed, since approval. Without an exception on record, the payer gives one.
  const use = await budgetUse(r.jobId);
  const over = overBudgetBy(use.budget, committedOf(use), 0);
  let exception: Exception | null = null;
  if (over > 0 && !r.overBudgetApprovedById) {
    const e = exceptionError(over, hasPermission(user.grant, "payments.authorize"), input.overBudgetReason);
    if (e) return { error: e };
    exception = { overBudgetApprovedById: user.id, overBudgetApprovedAt: new Date(), overBudgetReason: input.overBudgetReason };
  }
  return {
    request: { id: r.id, requestNumber: r.requestNumber, amount: Number(r.amount), jobId: r.jobId, jobNumber: r.job.jobNumber, requestedById: r.requestedById },
    paidFromId: input.paidFromId,
    paymentMethod: input.paymentMethod,
    reference: input.reference,
    exception,
    over,
  };
}

/** Records a prepared payment inside a transaction (once: a second payment fails). */
export async function recordPayment(tx: Prisma.TransactionClient, user: CurrentUser, p: ReadyPayment) {
  const r = p.request;
  const n = await tx.expenseRequest.updateMany({
    where: { id: r.id, status: "APPROVED" },
    data: { status: "PAID", paidById: user.id, paidAt: new Date(), paidFromId: p.paidFromId, paymentMethod: p.paymentMethod, paymentReference: p.reference, ...(p.exception ?? {}) },
  });
  if (n.count !== 1) throw new Error("This request was already paid -- reload the page.");
  await postStaffAdvance(tx, r.id, user.id);
  await audit(tx, user, {
    action: "EXPENSE_REQUEST_PAID",
    module: "Expenses",
    entityType: "ExpenseRequest",
    entityId: r.id,
    reference: r.requestNumber,
    jobId: r.jobId,
    message: `${r.requestNumber}: ${r.amount.toFixed(2)} paid to the officer as a staff advance (${p.paymentMethod.toLowerCase().replace(/_/g, " ")}${p.reference ? `, ref ${p.reference}` : ""})${p.exception ? `; ${p.over.toFixed(2)} over the job budget -- exception: ${p.exception.overBudgetReason}` : ""}.`,
  });
  await notify(tx, [r.requestedById], r.jobId, `${r.requestNumber} (${r.jobNumber}): ${r.amount.toFixed(2)} was paid to you -- confirm when you have received it.`);
}
