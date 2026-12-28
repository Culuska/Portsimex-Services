// Operations dashboard figures. Every job figure is limited to the jobs this
// person may see; approvals only count what they may decide.
import { prisma } from "@/lib/prisma";
import { jobScopeWhere, type CurrentUser } from "@/lib/session";
import { hasPermission, type Permission } from "@/lib/permission-catalog";
import { missingRequiredDocuments, slaState } from "@/lib/job-rules";

const ACTIVE = ["OPEN", "IN_PROGRESS", "WAITING"] as const;
export const TO_FINANCE = ["NOT_SUBMITTED", "RETURNED"] as const;
export const WITH_FINANCE = ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] as const;
// History modules that describe operational work.
const OPS_MODULES = ["Jobs", "Service Requests", "Expenses", "Finance handover", "Fleet", "Cases", "Quotes", "Documents"];

export type ServiceRow = { id: string; name: string; code: string; active: number; overdue: number; waiting: number; toFinance: number; withFinance: number; toInvoice: number; doneMonth: number; closedMonth: number };

export function monthStart(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Jobs in hand (and finished this month) for the service tables, within a job scope. */
export async function serviceRows(scope: ReturnType<typeof jobScopeWhere>, from: Date): Promise<ServiceRow[]> {
  const [jobs, closed] = await Promise.all([
    prisma.job.findMany({
      where: { ...scope, archivedAt: null, OR: [{ status: { in: [...ACTIVE, "COMPLETED"] } }, { completedAt: { gte: from } }] },
      select: { status: true, dueDate: true, completedAt: true, financeStatus: true, service: { select: { id: true, name: true, code: true } } },
    }),
    prisma.job.findMany({ where: { ...scope, status: "CLOSED", closedAt: { gte: from } }, select: { service: { select: { id: true, name: true, code: true } } } }),
  ]);
  const rows = new Map<string, ServiceRow>();
  const row = (s: { id: string; name: string; code: string }) => {
    if (!rows.has(s.id)) rows.set(s.id, { ...s, active: 0, overdue: 0, waiting: 0, toFinance: 0, withFinance: 0, toInvoice: 0, doneMonth: 0, closedMonth: 0 });
    return rows.get(s.id)!;
  };
  for (const j of jobs) {
    const r = row(j.service);
    if ((ACTIVE as readonly string[]).includes(j.status)) {
      r.active++;
      if (j.status === "WAITING") r.waiting++;
      if (slaState(j) === "OVERDUE") r.overdue++;
    }
    if (j.status === "COMPLETED") {
      if ((TO_FINANCE as readonly string[]).includes(j.financeStatus)) r.toFinance++;
      else if ((WITH_FINANCE as readonly string[]).includes(j.financeStatus)) r.withFinance++;
      else if (j.financeStatus === "ACCEPTED") r.toInvoice++;
    }
    if (j.completedAt && j.completedAt >= from) r.doneMonth++;
  }
  for (const j of closed) row(j.service).closedMonth++;
  return [...rows.values()].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}

export async function operationsData(me: CurrentUser) {
  const can = (p: Permission) => hasPermission(me.grant, p);
  const scope = jobScopeWhere(me);
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const from = monthStart();

  const [active, toFinance, newRequests, moneyToApprove, costsToApprove, extensions, variations, services] = await Promise.all([
    prisma.job.findMany({
      where: { ...scope, status: { in: [...ACTIVE] }, archivedAt: null },
      select: { id: true, status: true, dueDate: true, completedAt: true, responsibleId: true, documents: { select: { name: true, required: true, isOutput: true, received: true, waived: true } } },
    }),
    prisma.job.count({ where: { ...scope, status: "COMPLETED", financeStatus: { in: [...TO_FINANCE] } } }),
    can("requests.manage") || can("requests.approve") ? prisma.serviceRequest.count({ where: { status: { in: ["SUBMITTED", "REVIEWED", "QUOTED"] } } }) : Promise.resolve(null),
    can("expenses.approve") ? prisma.expenseRequest.count({ where: { status: "SUBMITTED", requestedById: { not: me.id } } }) : Promise.resolve(0),
    can("expenses.approve") ? prisma.expense.count({ where: { status: "PENDING_APPROVAL", OR: [{ createdById: null }, { createdById: { not: me.id } }] } }) : Promise.resolve(0),
    can("jobs.supervise") ? prisma.rentalExtension.count({ where: { status: "PENDING", requestedById: { not: me.id } } }) : Promise.resolve(0),
    can("jobs.supervise") ? prisma.quoteVariation.count({ where: { status: "PENDING", createdById: { not: me.id } } }) : Promise.resolve(0),
    serviceRows(scope, from),
  ]);

  const overdue = active.filter((j) => slaState(j) === "OVERDUE").length;
  const dueToday = active.filter((j) => slaState(j) === "DUE_TODAY").length;
  const unassigned = active.filter((j) => !j.responsibleId).length;
  const missingDocs = active.filter((j) => missingRequiredDocuments(j.documents).length > 0).length;
  const approvals = moneyToApprove + costsToApprove + extensions + variations;

  // Recent activity on the jobs this person can see.
  const visible = Object.keys(scope).length === 0 ? null : (await prisma.job.findMany({ where: scope, select: { id: true }, orderBy: { updatedAt: "desc" }, take: 500 })).map((j) => j.id);
  const activity = await prisma.auditLog.findMany({
    where: { module: { in: OPS_MODULES }, ...(visible ? { jobId: { in: visible } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { id: true, createdAt: true, message: true, actorName: true, jobId: true, action: true, actor: { select: { name: true } } },
  });

  return {
    kpi: { inProgress: active.length, newRequests, unassigned, overdue, toFinance, approvals },
    services,
    activity,
    alerts: { overdue, dueToday, unassigned, approvals, toFinance, missingDocs },
    today,
  };
}
