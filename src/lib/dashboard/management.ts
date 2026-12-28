// Manager / Owner dashboard: company-wide operations, money and team. Job
// figures use the existing journey rules, so every job sits in exactly one
// pipeline step; money figures reuse the Finance dashboard's calculations.
import { prisma } from "@/lib/prisma";
import { invoiceBalance } from "@/lib/invoices";
import { slaState } from "@/lib/job-rules";
import { jobJourneySelect, journeyFactsOf } from "@/lib/jobs";
import { jobStep, readyToClose } from "@/lib/journey";
import type { PipelineColumn } from "@/app/(app)/Pipeline";
import { formatCurrency, formatDate } from "@/lib/format";
import { ledgerTotals, monthlyLedger, type Period } from "./finance";
import { serviceRows } from "./operations";

const ACTIVE = ["OPEN", "IN_PROGRESS", "WAITING"] as const;
const DAY = 86_400_000;

export async function managementData(p: Period, withMoney: boolean) {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const [requests, active, completed, closedCount, activeCustomers, services, unpaid] = await Promise.all([
    prisma.serviceRequest.findMany({ where: { status: { in: ["SUBMITTED", "REVIEWED", "QUOTED"] } }, select: { id: true, requestNumber: true, status: true, priority: true, requestDate: true, client: { select: { name: true } }, quote: { select: { items: { select: { quantity: true, unitPrice: true } } } } }, orderBy: { createdAt: "asc" } }),
    prisma.job.findMany({ where: { status: { in: [...ACTIVE] }, archivedAt: null }, select: { id: true, jobNumber: true, status: true, dueDate: true, completedAt: true, responsibleId: true, estimatedRevenue: true, client: { select: { name: true } }, service: { select: { name: true } } }, orderBy: { dueDate: { sort: "asc", nulls: "last" } } }),
    prisma.job.findMany({ where: { status: "COMPLETED" }, select: { ...jobJourneySelect, jobNumber: true, completedAt: true, updatedAt: true, responsibleId: true, client: { select: { name: true } } }, orderBy: { completedAt: "asc" } }),
    prisma.job.count({ where: { status: "CLOSED", closedAt: { gte: p.from, lt: p.to } } }),
    prisma.client.count({ where: { stage: "ACTIVE" } }),
    serviceRows({}, p.from),
    prisma.invoice.findMany({ where: { status: { notIn: ["DRAFT", "CANCELLED", "PAID"] } }, include: { items: true, payments: true, client: { select: { name: true } } }, orderBy: { dueDate: "asc" } }),
  ]);

  const steps = completed.map((j) => ({ j, f: journeyFactsOf(j), step: jobStep(journeyFactsOf(j)) }));
  const withFinance = steps.filter((x) => x.step === "finance");
  const toBill = steps.filter((x) => x.step === "billing");
  const toClose = steps.filter((x) => readyToClose(x.f));
  const balances = unpaid.map((i) => ({ i, b: invoiceBalance(i) })).filter((x) => x.b > 0.005);
  const receivable = balances.reduce((s, x) => s + x.b, 0);
  const overdueJobs = active.filter((j) => slaState(j) === "OVERDUE");
  const quoteValue = (r: (typeof requests)[number]) => r.quote?.items.reduce((s, i) => s + Number(i.quantity) * Number(i.unitPrice), 0) ?? 0;
  const money = (n: number) => (withMoney && n > 0.005 ? formatCurrency(n) : undefined);

  const pipeline: PipelineColumn[] = [
    {
      step: 1,
      label: "New requests",
      who: "Manager",
      count: requests.length,
      value: money(requests.reduce((s, r) => s + quoteValue(r), 0)) ? `${money(requests.reduce((s, r) => s + quoteValue(r), 0))} quoted` : requests.length ? "waiting for review" : undefined,
      items: requests.slice(0, 3).map((r) => ({ href: `/service-requests/${r.id}`, title: `${r.requestNumber} · ${r.client.name}`, meta: `${r.status.toLowerCase()} · ${formatDate(r.requestDate)}`, flag: r.priority === "URGENT" ? ("red" as const) : undefined })),
      viewAll: "/service-requests?f=approval",
      empty: "No requests waiting.",
    },
    {
      step: 2,
      label: "In operations",
      who: "Operations",
      count: active.length,
      value: overdueJobs.length ? `${overdueJobs.length} overdue` : money(active.reduce((s, j) => s + Number(j.estimatedRevenue ?? 0), 0)) ? `${money(active.reduce((s, j) => s + Number(j.estimatedRevenue ?? 0), 0))} expected` : "on schedule",
      items: active.slice(0, 3).map((j) => ({ href: `/jobs/${j.id}`, title: `${j.jobNumber} · ${j.client.name}`, meta: `${j.service.name}${j.dueDate ? ` · due ${formatDate(j.dueDate)}` : ""}`, flag: slaState(j) === "OVERDUE" ? ("red" as const) : undefined })),
      viewAll: "/jobs?f=active",
      empty: "No active jobs.",
    },
    {
      step: 3,
      label: "Finance review",
      who: "Finance",
      count: withFinance.length,
      value: withFinance.length ? "sent, waiting or returned" : undefined,
      items: withFinance.slice(0, 3).map(({ j, f }) => ({ href: `/jobs/${j.id}#handover`, title: `${j.jobNumber} · ${j.client.name}`, meta: (f.financeStatus ?? "").replace(/_/g, " ").toLowerCase(), flag: f.financeStatus === "RETURNED" ? ("red" as const) : f.financeStatus === "NOT_SUBMITTED" ? ("amber" as const) : undefined })),
      viewAll: "/finance/handover",
      empty: "Nothing with Finance.",
    },
    {
      step: 4,
      label: "To invoice",
      who: "Finance",
      count: toBill.length,
      value: money(toBill.reduce((s, x) => s + x.f.unbilled, 0)) ? `${money(toBill.reduce((s, x) => s + x.f.unbilled, 0))} of costs to re-charge` : toBill.length ? "work done, not billed" : undefined,
      items: toBill.slice(0, 3).map(({ j }) => ({ href: `/jobs/${j.id}#billing`, title: `${j.jobNumber} · ${j.client.name}`, meta: `completed ${formatDate(j.completedAt)}` })),
      viewAll: "/jobs?f=billing",
      empty: "Nothing to invoice.",
    },
    {
      step: 5,
      label: "Awaiting payment",
      who: "Finance",
      count: balances.length,
      value: money(receivable) ? `${money(receivable)} receivable` : undefined,
      items: balances.slice(0, 3).map(({ i, b }) => ({ href: `/invoices/${i.id}`, title: `${i.invoiceNumber} · ${i.client.name}`, meta: `${withMoney ? `${formatCurrency(b)} ` : ""}due ${formatDate(i.dueDate)}`, flag: i.dueDate < today ? ("red" as const) : undefined })),
      viewAll: "/invoices?f=unpaid",
      empty: "Every issued invoice is paid.",
    },
    {
      step: 6,
      label: "Ready to close",
      who: "Finance",
      count: toClose.length,
      value: money(toClose.reduce((s, x) => s + x.f.invoiced, 0)) ? `${money(toClose.reduce((s, x) => s + x.f.invoiced, 0))} paid` : undefined,
      items: toClose.slice(0, 3).map(({ j }) => ({ href: `/jobs/${j.id}`, title: `${j.jobNumber} · ${j.client.name}`, meta: "done, billed and paid" })),
      viewAll: "/jobs?f=closing",
      empty: "Nothing to close.",
    },
    { step: 7, label: "Closed", who: "Manager", count: closedCount, value: p.label.toLowerCase(), items: [], viewAll: "/jobs?f=closed", empty: "Finished jobs appear here." },
  ];

  // Team: every active staff member and what they have in hand.
  const [staff, tasks, done, lastSeen] = await Promise.all([
    prisma.user.findMany({ where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.jobTask.groupBy({ by: ["assigneeId"], where: { status: { in: ["TODO", "IN_PROGRESS"] }, assigneeId: { not: null }, job: { status: { in: [...ACTIVE] } } }, _count: { _all: true } }),
    prisma.job.groupBy({ by: ["responsibleId"], where: { completedAt: { gte: p.from, lt: p.to }, responsibleId: { not: null } }, _count: { _all: true } }),
    prisma.auditLog.groupBy({ by: ["actorId"], where: { actorId: { not: null } }, _max: { createdAt: true } }),
  ]);
  const taskN = new Map(tasks.map((t) => [t.assigneeId, t._count._all]));
  const doneN = new Map(done.map((t) => [t.responsibleId, t._count._all]));
  const seen = new Map(lastSeen.map((t) => [t.actorId, t._max.createdAt]));
  const team = staff.map((u) => {
    const mine = active.filter((j) => j.responsibleId === u.id);
    const finished = completed.filter((j) => j.responsibleId === u.id).length;
    return {
      id: u.id,
      name: u.name,
      // In hand: active jobs plus finished ones still going through Finance.
      assigned: mine.length + finished,
      inProgress: mine.filter((j) => j.status === "IN_PROGRESS").length,
      overdue: mine.filter((j) => slaState(j) === "OVERDUE").length,
      completed: doneN.get(u.id) ?? 0,
      tasks: taskN.get(u.id) ?? 0,
      lastSeen: seen.get(u.id) ?? null,
    };
  });

  // Money (only for people who may see it).
  const fin = withMoney
    ? await (async () => {
        const [totals, monthly, received, payables, billsOpen, toApprove, staleFinance] = await Promise.all([
          ledgerTotals(p.from, p.to),
          monthlyLedger(6),
          prisma.payment.aggregate({ where: { advanceId: null, paidAt: { gte: p.from, lt: p.to }, invoice: { status: { not: "CANCELLED" } } }, _sum: { amount: true } }),
          prisma.$queryRaw<{ balance: string }[]>`SELECT COALESCE(SUM(balance), 0)::text AS balance FROM account_balances WHERE code = '2000'`,
          prisma.supplierBill.count({ where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } } }),
          prisma.expenseRequest.count({ where: { status: "SUBMITTED" } }),
          prisma.job.count({ where: { financeStatus: { in: ["PENDING_REVIEW", "UNDER_REVIEW"] }, updatedAt: { lt: new Date(today.getTime() - 3 * DAY) } } }),
        ]);
        return { totals, monthly, received: Number(received._sum.amount ?? 0), payables: Number(payables[0]?.balance ?? 0), billsOpen, toApprove, staleFinance };
      })()
    : null;

  return {
    kpi: {
      activeJobs: active.length,
      activeCustomers,
      completedMonth: services.reduce((s, r) => s + r.doneMonth, 0),
      closedMonth: closedCount,
      receivable,
    },
    pipeline,
    services,
    team,
    fin,
    alerts: {
      overdueJobs: overdueJobs.length,
      unassigned: active.filter((j) => !j.responsibleId).length,
      returned: withFinance.filter((x) => x.f.financeStatus === "RETURNED").length,
      overdueInvoices: balances.filter((x) => x.i.dueDate < today).length,
    },
  };
}
