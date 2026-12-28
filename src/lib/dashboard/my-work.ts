// "My work": the things this person should do, most urgent first. Shared by
// the My work page and the dashboards. Every query is limited to what the
// person may see and do (job scope, permissions, maker-checker).
import { prisma } from "@/lib/prisma";
import { jobScopeWhere, type CurrentUser } from "@/lib/session";
import { hasPermission, type Permission } from "@/lib/permission-catalog";
import { jobJourneySelect, journeyFactsOf } from "@/lib/jobs";
import { jobNextAction, jobStep } from "@/lib/journey";
import { invoiceGrandTotal } from "@/lib/invoices";
import type { Prisma } from "@/generated/prisma/client";

export type WorkState = "overdue" | "today" | "upcoming" | "none" | "done";
export type WorkItem = {
  key: string;
  href: string;
  what: string;
  ref: string;
  customer: string | null;
  person: string | null;
  due: Date | null;
  state: WorkState;
  priority: "URGENT" | "HIGH" | "NORMAL" | "LOW";
  note?: string;
  rank: number;
};

const DAY = 86_400_000;

function stateOf(due: Date | null, today: Date): WorkState {
  if (!due) return "none";
  if (due < today) return "overdue";
  if (due < new Date(today.getTime() + DAY)) return "today";
  return "upcoming";
}
const rankOf = (s: WorkState, p: WorkItem["priority"]) => (s === "overdue" ? 0 : p === "URGENT" ? 1 : s === "today" ? 2 : p === "HIGH" ? 3 : 5);

export async function myWork(me: CurrentUser): Promise<WorkItem[]> {
  const can = (p: Permission) => hasPermission(me.grant, p);
  const scope = jobScopeWhere(me);
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const jobSelect = { ...jobJourneySelect, jobNumber: true, dueDate: true, priority: true, completedAt: true, client: { select: { name: true } }, responsible: { select: { name: true } } } as const;

  const [mine, tasks, toReview, financeInbox, accepted, requests, expenses, awaitingApproval] = await Promise.all([
    prisma.job.findMany({
      where: { ...scope, responsibleId: me.id, archivedAt: null, OR: [{ status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } }, { status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED"] } }] },
      select: jobSelect,
      orderBy: { dueDate: { sort: "asc", nulls: "last" } },
      take: 60,
    }),
    prisma.jobTask.findMany({
      where: { assigneeId: me.id, status: { in: ["TODO", "IN_PROGRESS"] }, job: { ...scope, status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } } },
      select: { id: true, title: true, dueDate: true, priority: true, jobId: true, job: { select: { jobNumber: true, client: { select: { name: true } } } } },
      orderBy: { dueDate: { sort: "asc", nulls: "last" } },
      take: 40,
    }),
    // Operations Managers: completed jobs waiting for their review and hand-over.
    can("jobs.supervise")
      ? prisma.job.findMany({ where: { ...scope, status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED"] }, NOT: { responsibleId: me.id } }, select: jobSelect, orderBy: { completedAt: "asc" }, take: 30 })
      : Promise.resolve([]),
    can("invoices.manage")
      ? prisma.job.findMany({ where: { ...scope, financeStatus: { in: ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] } }, select: jobSelect, orderBy: { updatedAt: "asc" }, take: 30 })
      : Promise.resolve([]),
    // Accepted jobs still to invoice, collect or close.
    can("invoices.manage") ? prisma.job.findMany({ where: { ...scope, status: "COMPLETED", financeStatus: "ACCEPTED" }, select: jobSelect, orderBy: { completedAt: "asc" }, take: 80 }) : Promise.resolve([]),
    can("requests.approve")
      ? prisma.serviceRequest.findMany({ where: { status: { in: ["SUBMITTED", "REVIEWED", "QUOTED"] } }, select: { id: true, requestNumber: true, priority: true, requiredBy: true, status: true, client: { select: { name: true } } }, orderBy: { createdAt: "asc" }, take: 30 })
      : Promise.resolve([]),
    can("expenses.approve")
      ? prisma.expense.findMany({ where: { status: "PENDING_APPROVAL", OR: [{ createdById: null }, { createdById: { not: me.id } }] }, select: { id: true, description: true, expenseNumber: true, job: { select: { jobNumber: true, client: { select: { name: true } } } } }, orderBy: { createdAt: "asc" }, take: 20 })
      : Promise.resolve([]),
    // Big invoices waiting for a second person's approval.
    can("invoices.manage") || can("payments.authorize")
      ? prisma.invoice.findMany({
          where: { status: "DRAFT", approvalRequestedAt: { not: null }, approvedAt: null },
          select: { id: true, invoiceNumber: true, approvalRequestedById: true, discountAmount: true, taxRate: true, client: { select: { name: true } }, approvalRequestedBy: { select: { name: true } }, items: { select: { quantity: true, unitPrice: true, sourceExpenseId: true, jobId: true } } },
          orderBy: { approvalRequestedAt: "asc" },
          take: 30,
        })
      : Promise.resolve([]),
  ]);

  const items: WorkItem[] = [];
  const waitingJobs = new Set(awaitingApproval.flatMap((i) => i.items.map((it) => it.jobId).filter((id): id is string => !!id)));
  const jobItem = (j: (typeof mine)[number], what: string, href: string, note?: string): WorkItem => {
    const due = j.status === "COMPLETED" ? null : j.dueDate;
    const state = j.financeStatus === "RETURNED" ? "overdue" : stateOf(due, today);
    const priority = j.priority as WorkItem["priority"];
    return { key: `job-${j.id}-${what}`, href, what, ref: j.jobNumber, customer: j.client.name, person: j.responsible?.name ?? null, due, state, priority, note, rank: rankOf(state, priority) };
  };

  for (const j of mine) {
    let next = jobNextAction(journeyFactsOf(j));
    if (!next || next.who === "Finance") continue;
    if (j.status === "COMPLETED" && !can("jobs.supervise")) {
      if (j.financeStatus !== "RETURNED") continue; // with the manager for review
      next = { ...next, label: "Fix what Finance asked -- your manager sends it again" };
    }
    items.push(jobItem(j, next.label, `/jobs/${j.id}${next.href ?? ""}`, j.financeStatus === "RETURNED" ? "Returned by Finance" : undefined));
  }
  for (const j of toReview) {
    items.push(jobItem(j, j.financeStatus === "RETURNED" ? "Correct and send back to Finance" : "Review the completed job and send it to Finance", `/jobs/${j.id}#handover`, j.completedAt ? "Completed" : undefined));
  }
  for (const j of financeInbox) items.push({ ...jobItem(j, j.financeStatus === "AMENDMENT_REQUESTED" ? "Decide on a charge change" : "Check the job Operations sent", `/jobs/${j.id}#handover`), state: "today", rank: 2 });
  for (const j of accepted) {
    const f = journeyFactsOf(j);
    const step = jobStep(f);
    const next = jobNextAction(f);
    if (!next || next.who !== "Finance") continue;
    if (step === "billing" && waitingJobs.has(j.id) && next.label.startsWith("Issue the draft")) {
      items.push({ ...jobItem(j, "Invoice waiting for approval -- issue it once approved", `/jobs/${j.id}#billing`), state: "none", rank: 7 });
      continue;
    }
    const rank = step === "billing" ? 4 : step === "payment" ? 5 : 3; // closing is one click
    items.push({ ...jobItem(j, next.label, `/jobs/${j.id}${step === "closed" ? "#workflow" : "#billing"}`), state: step === "payment" ? "none" : "today", rank });
  }
  if (can("payments.authorize")) {
    for (const inv of awaitingApproval) {
      if (inv.approvalRequestedById === me.id && !me.grant.superAdmin) continue; // never one's own
      items.push({ key: `inv-${inv.id}`, href: `/invoices/${inv.id}`, what: "Approve an invoice before it is issued", ref: inv.invoiceNumber, customer: inv.client.name, person: inv.approvalRequestedBy?.name ?? null, due: null, state: "today", priority: "NORMAL", note: `$${invoiceGrandTotal(inv).toFixed(2)}`, rank: 2 });
    }
  }
  for (const t of tasks) {
    const state = stateOf(t.dueDate, today);
    const priority = t.priority as WorkItem["priority"];
    items.push({ key: `task-${t.id}`, href: `/jobs/${t.jobId}#tasks`, what: t.title, ref: t.job.jobNumber, customer: t.job.client.name, person: me.name, due: t.dueDate, state, priority, rank: rankOf(state, priority) + 1 });
  }
  for (const r of requests) {
    const state = stateOf(r.requiredBy, today);
    const priority = r.priority as WorkItem["priority"];
    items.push({ key: `sr-${r.id}`, href: `/service-requests/${r.id}`, what: r.status === "QUOTED" ? "Approve the request once the customer accepts" : "Review the customer's request", ref: r.requestNumber, customer: r.client.name, person: null, due: r.requiredBy, state, priority, rank: rankOf(state, priority) + 1 });
  }
  for (const e of expenses) {
    items.push({ key: `exp-${e.id}`, href: `/expenses/${e.id}`, what: `Approve a cost: ${e.description}`, ref: e.job?.jobNumber ?? e.expenseNumber ?? "Expense", customer: e.job?.client.name ?? null, person: null, due: null, state: "today", priority: "NORMAL", rank: 2 });
  }

  // Money requests: each step goes to whoever takes it (never the requester for checks).
  const steps: { where: Prisma.ExpenseRequestWhereInput; show: boolean; what: string; rank: number }[] = [
    { where: { status: "SUBMITTED", requestedById: { not: me.id } }, show: can("expenses.approve"), what: "Approve a money request", rank: 2 },
    { where: { status: "APPROVED", requestedById: { not: me.id } }, show: can("expenses.pay"), what: "Pay a money request", rank: 2 },
    { where: { status: "SPENT_SUBMITTED", requestedById: { not: me.id } }, show: can("expenses.approve"), what: "Verify the receipts", rank: 3 },
    { where: { status: "VERIFIED" }, show: can("expenses.pay"), what: "Settle a staff advance", rank: 3 },
    { where: { status: "RETURNED", requestedById: me.id }, show: true, what: "Correct your money request", rank: 1 },
    { where: { status: "PAID", requestedById: me.id }, show: true, what: "Confirm you received the money", rank: 2 },
    { where: { status: "RECEIVED", requestedById: me.id }, show: true, what: "Record what you spent and attach receipts", rank: 3 },
  ];
  const rows = await Promise.all(
    steps.map((s) =>
      s.show
        ? prisma.expenseRequest.findMany({ where: s.where, orderBy: { updatedAt: "asc" }, take: 20, select: { id: true, requestNumber: true, amount: true, requestedBy: { select: { name: true } }, job: { select: { jobNumber: true, client: { select: { name: true } } } } } })
        : Promise.resolve([]),
    ),
  );
  steps.forEach((s, i) => {
    for (const r of rows[i]) {
      items.push({ key: `er-${r.id}-${i}`, href: `/expense-requests/${r.id}`, what: s.what, ref: `${r.requestNumber} · ${r.job.jobNumber}`, customer: r.job.client.name, person: r.requestedBy.name, due: null, state: s.rank <= 2 ? "today" : "none", priority: "NORMAL", note: `$${Number(r.amount).toFixed(2)}`, rank: s.rank });
    }
  });

  return items.sort((a, b) => a.rank - b.rank || (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
}
