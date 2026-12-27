// Job budget usage from the database, and the one-time usage alerts.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { audit, type AuditActor } from "@/lib/audit";
import { notify, usersWithPermission } from "@/lib/handover";
import { alertLevel, committedOf, type BudgetUse } from "@/lib/budget-rules";

type Db = Prisma.TransactionClient | typeof prisma;

// Approved or paid out, receipts not verified yet: still money committed to the job.
const ADVANCE_STATUSES = ["APPROVED", "PAID", "RECEIVED", "SPENT_SUBMITTED"] as const;
const PENDING_STATUSES = ["SUBMITTED", "RETURNED"] as const;

export async function budgetUse(jobId: string, db: Db = prisma): Promise<BudgetUse> {
  const [job, costs, advances, requested] = await Promise.all([
    db.job.findUniqueOrThrow({ where: { id: jobId }, select: { budgetAmount: true } }),
    db.expense.aggregate({ where: { jobId, status: { not: "REJECTED" } }, _sum: { amount: true } }),
    db.expenseRequest.aggregate({ where: { jobId, status: { in: [...ADVANCE_STATUSES] } }, _sum: { amount: true } }),
    db.expenseRequest.aggregate({ where: { jobId, status: { in: [...PENDING_STATUSES] } }, _sum: { amount: true } }),
  ]);
  return {
    budget: job.budgetAmount === null ? null : Number(job.budgetAmount),
    costs: Number(costs._sum.amount ?? 0),
    advances: Number(advances._sum.amount ?? 0),
    requested: Number(requested._sum.amount ?? 0),
  };
}

/**
 * After money is committed (or the budget changes): sends the 75 / 90 / 100%
 * alert once per level to the job's officer and the managers who supervise
 * jobs. If usage drops (budget raised), the level resets so it can alert again.
 */
export async function refreshBudgetAlert(db: Prisma.TransactionClient, jobId: string, actor: AuditActor) {
  const job = await db.job.findUniqueOrThrow({ where: { id: jobId }, select: { jobNumber: true, budgetAlertLevel: true, responsibleId: true } });
  const use = await budgetUse(jobId, db);
  const level = alertLevel(use.budget, committedOf(use));
  if (level === job.budgetAlertLevel) return;
  await db.job.update({ where: { id: jobId }, data: { budgetAlertLevel: level } });
  if (level < job.budgetAlertLevel || level === 0) return;
  const committed = committedOf(use);
  const message =
    level >= 100
      ? `${job.jobNumber} has reached its budget: ${committed.toFixed(2)} of ${use.budget!.toFixed(2)}.`
      : `${job.jobNumber} has used ${level}% of its budget: ${committed.toFixed(2)} of ${use.budget!.toFixed(2)}.`;
  const to = [...(job.responsibleId ? [job.responsibleId] : []), ...(await usersWithPermission("jobs.supervise", db))];
  await notify(db, to, jobId, message);
  await audit(db, actor, { action: "BUDGET_ALERT", module: "Jobs", entityType: "Job", entityId: jobId, reference: job.jobNumber, jobId, message });
}
