// Data side of the Operations -> Finance handover (rules live in
// handover-rules.ts).
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isExpenseBilled, type InvoiceStatus } from "@/lib/job-finance";
import { missingOutputDocuments, missingRequiredDocuments } from "@/lib/job-rules";
import { freightKindOf } from "@/lib/freight-procedures";
import { isExemptionService } from "@/lib/exemption-procedure";
import { handoverChecklist, readServiceCharges, type ChecklistItem } from "@/lib/handover-rules";
import { LEGACY_STAFF_PERMISSIONS, type Permission } from "@/lib/permission-catalog";
import { serviceForm } from "@/lib/service-forms";
import { isOpen, type RequestStatus } from "@/lib/expense-request-rules";
import { budgetUse } from "@/lib/budget";
import { committedOf, overBudgetBy } from "@/lib/budget-rules";

type Db = Prisma.TransactionClient | typeof prisma;

export async function loadHandover(jobId: string, db: Db = prisma) {
  return db.financeHandover.findMany({
    where: { jobId },
    orderBy: { round: "desc" },
    include: {
      submittedBy: { select: { id: true, name: true } },
      reviewedBy: { select: { id: true, name: true } },
      returnedTo: { select: { id: true, name: true } },
    },
  });
}
export type HandoverRound = Awaited<ReturnType<typeof loadHandover>>[number];

/** The checklist for a job, worked out from its documents and costs. */
export async function jobChecklist(
  jobId: string,
  db: Db = prisma,
): Promise<{ items: ChecklistItem[]; billingTotal: number; costTotal: number; orderCharges: { description: string; amount: number }[] }> {
  const job = await db.job.findUniqueOrThrow({
    where: { id: jobId },
    select: {
      status: true,
      service: { select: { code: true, category: true, formKey: true, handoverChecks: true } },
      details: true,
      lines: { select: { data: true, status: true, amount: true, reference: true, reversalOfId: true, reversedBy: { select: { id: true } } } },
      expenseRequests: { select: { requestNumber: true, status: true } },
      documents: { select: { name: true, required: true, isOutput: true, received: true, waived: true } },
      expenses: {
        select: {
          amount: true,
          status: true,
          billingType: true,
          markupAmount: true,
          receiptUrl: true,
          invoiceItem: { select: { invoice: { select: { status: true } } } },
        },
      },
    },
  });
  const live = job.expenses.filter((e) => e.status !== "REJECTED");
  const items = handoverChecklist({
    jobStatus: job.status,
    serviceCategory: job.service.category,
    isExemption: isExemptionService(job.service.code),
    freight: !!freightKindOf(job.service.code),
    missingDocs: missingRequiredDocuments(job.documents).length,
    missingOutput: missingOutputDocuments(job.documents).length,
    costsAwaitingApproval: live.filter((e) => e.status === "PENDING_APPROVAL").length,
    paidCostsWithoutReceipt: live.filter((e) => e.status === "PAID" && !e.receiptUrl).length,
    costCount: live.length,
  });
  // The service's own rules (e.g. every MEV passport decided and returned)
  // and the extra ticks set in Settings -> Services & procedures.
  const form = serviceForm(job.service.formKey);
  if (form?.handoverBlockers) {
    const reasons = form.handoverBlockers((job.details ?? {}) as Record<string, string | number | string[] | null>, job.lines.map((l) => ({ data: l.data, status: l.status, reversalOfId: l.reversalOfId, reversedBy: !!l.reversedBy })));
    items.push({ key: "service_rules", kind: "auto", level: "block", label: `${form.name}: order complete`, ok: reasons.length === 0, detail: reasons.length ? reasons.join("; ") : undefined });
  }
  // Money given to officers must be settled first: its costs belong in the
  // package Finance checks, and no advance stays open on a job sent to billing.
  const openRequests = job.expenseRequests.filter((r) => isOpen(r.status as RequestStatus));
  items.push({
    key: "money_requests",
    kind: "auto",
    level: "block",
    label: "Money requests settled",
    ok: openRequests.length === 0,
    detail: openRequests.length ? `${openRequests.map((r) => r.requestNumber).join(", ")} still open` : undefined,
  });
  // Over budget is shown to Finance (the exceptions were authorized on the way).
  const use = await budgetUse(jobId, db);
  if (use.budget !== null) {
    const over = overBudgetBy(use.budget, committedOf(use), 0);
    items.push({ key: "budget", kind: "auto", level: "warn", label: "Within budget", ok: over === 0, detail: over > 0 ? `${over.toFixed(2)} over the budget of ${use.budget.toFixed(2)}` : undefined });
  }
  // Rows the service bills by itself (successful top-ups), as service charges.
  const stored = job.lines.map((l) => ({ data: l.data, status: l.status, amount: l.amount === null ? null : Number(l.amount), reference: l.reference, reversalOfId: l.reversalOfId, reversedBy: !!l.reversedBy }));
  const orderCharges = form?.billableLines ? form.billableLines((job.details ?? {}) as Record<string, string | number | string[] | null>, stored).filter((c) => c.amount > 0).map((c) => ({ description: c.description.slice(0, 200), amount: round2(c.amount) })) : [];
  const extra = Array.isArray(job.service.handoverChecks) ? (job.service.handoverChecks as { key?: unknown; label?: unknown }[]) : [];
  for (const c of extra) {
    if (typeof c?.key === "string" && typeof c?.label === "string" && !items.some((i) => i.key === c.key)) items.push({ key: c.key, kind: "confirm", label: c.label });
  }
  const costTotal = live.reduce((s, e) => s + Number(e.amount), 0);
  // What will be re-charged to the customer, not counting what is already billed.
  const billingTotal = live
    .filter((e) => e.billingType !== "NON_BILLABLE" && !isExpenseBilled((e.invoiceItem?.invoice.status as InvoiceStatus | undefined) ?? null))
    .reduce((s, e) => s + Number(e.amount) + (e.billingType === "BILLABLE_WITH_MARKUP" ? Number(e.markupAmount) : 0), 0);
  return { items, billingTotal: round2(billingTotal), costTotal: round2(costTotal), orderCharges };
}

/** The latest accepted round's service charges that are not on a live invoice yet. */
export async function unbilledServiceCharges(jobId: string, db: Db = prisma) {
  const accepted = await db.financeHandover.findFirst({
    where: { jobId, kind: "SUBMISSION", outcome: "ACCEPTED" },
    orderBy: { round: "desc" },
  });
  if (!accepted) return null;
  const charges = readServiceCharges(accepted.serviceCharges);
  if (charges.length === 0) return null;
  if (accepted.serviceChargesInvoiceId) {
    const inv = await db.invoice.findUnique({ where: { id: accepted.serviceChargesInvoiceId }, select: { status: true } });
    if (inv && inv.status !== "CANCELLED") return null;
  }
  return { handoverId: accepted.id, round: accepted.round, charges };
}

/** Active users who hold a permission (for notifications). */
export async function usersWithPermission(permission: Permission, db: Db = prisma) {
  const users = await db.user.findMany({
    where: {
      active: true,
      OR: [
        { role: { in: ["ADMIN", "SUPERVISOR"] } },
        { role: "STAFF", accessProfile: { permissions: { has: permission } } },
        // Staff without a profile keep the original staff permissions.
        ...(LEGACY_STAFF_PERMISSIONS.includes(permission) ? [{ role: "STAFF" as const, accessProfileId: null }] : []),
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

/**
 * Ask for an approval once per item: a person who is blocked and tries again
 * doesn't send the same request twice. `key` names the item (e.g. "QP:<quoteId>").
 */
export async function notifyOnce(db: Db, userIds: string[], jobId: string | null, message: string, key: string) {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  await db.notification.createMany({ data: ids.map((userId) => ({ userId, jobId, type: "APPROVAL_NEEDED" as const, message, dedupeKey: `${key}:${userId}` })), skipDuplicates: true });
}

export async function notify(db: Db, userIds: string[], jobId: string | null, message: string) {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  await db.notification.createMany({ data: ids.map((userId) => ({ userId, jobId, type: "APPROVAL_NEEDED" as const, message })) });
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
