import Link from "next/link";
import { redirect } from "next/navigation";
import { jobScopeWhere, requireUser } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { isFullAccessRole } from "@/lib/roles";
import { OPERATION_QUEUES, operationQueues, type OperationQueue } from "@/lib/freight-procedures";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { formatCurrency, formatDate } from "@/lib/format";
import { invoiceBalance } from "@/lib/invoices";
import { detailsOf, financialsOf, jobFinanceSelect, jobJourneySelect, journeyFactsOf } from "@/lib/jobs";
import { jobNextAction, jobStep, readyToClose } from "@/lib/journey";
import Pipeline, { type PipelineColumn } from "./Pipeline";
import { summarize } from "@/lib/job-finance";
import { missingRequiredDocuments, slaState } from "@/lib/job-rules";
import { SERVICE_CATEGORIES, SERVICE_CATEGORY_LABELS } from "@/lib/service-templates";
import { Badge, Card, EmptyState, StatCard } from "@/components/ui";
import { roleSummary } from "@/lib/role-summary";

// Scoped roles land on their own portal -- this dashboard shows
// company-wide operational and financial data that isn't appropriate for them.
const ROLE_HOME: Record<string, string> = {
  VENDOR: "/my-shipments",
  MINISTRY_OFFICER: "/ministry",
  MINISTRY_REGISTRAR: "/ministries",
  LOGISTICS_STAFF: "/deliveries",
  CUSTOMER: "/portal",
};

export default async function DashboardPage() {
  const me = await requireUser();
  const session = { user: me };
  const home = ROLE_HOME[me.role];
  if (home) redirect(home);
  // Each section shows only with the matching permission; job figures are
  // limited to the jobs this user may see.
  const isManager = hasPermission(me.grant, "reports.operational") || hasPermission(me.grant, "reports.financial");
  const canApprove = hasPermission(me.grant, "expenses.approve");
  const scope = jobScopeWhere(me);

  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const yearStart = new Date(today.getFullYear(), 0, 1);

  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const [activeJobs, myTasks, awaitingRequests, pendingExpenses, invoices, balances, yearJobs, followUpsDue, docsExpiring, completedJobs, closedThisMonth] = await Promise.all([
    prisma.job.findMany({
      where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] }, ...scope },
      include: { client: true, service: true, responsible: true, documents: true, stages: { where: { status: "IN_PROGRESS" }, select: { name: true } } },
      orderBy: { dueDate: { sort: "asc", nulls: "last" } },
    }),
    prisma.jobTask.findMany({
      where: { assigneeId: session.user.id, status: { in: ["TODO", "IN_PROGRESS"] }, job: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING", "COMPLETED"] } } },
      include: { job: true },
      orderBy: { dueDate: { sort: "asc", nulls: "last" } },
      take: 10,
    }),
    prisma.serviceRequest.findMany({ where: { status: { in: ["SUBMITTED", "REVIEWED", "QUOTED"] } }, include: { client: true, _count: { select: { lines: true } } }, orderBy: { createdAt: "asc" } }),
    // Not the ones this person recorded: they can't approve those (maker-checker).
    prisma.expense.findMany({ where: { status: "PENDING_APPROVAL", OR: [{ createdById: null }, { createdById: { not: me.id } }] }, orderBy: { createdAt: "asc" }, take: 10 }),
    prisma.invoice.findMany({ where: { status: { notIn: ["DRAFT", "CANCELLED"] } }, include: { items: true, payments: true, client: { select: { name: true } } }, orderBy: { dueDate: "asc" } }),
    prisma.$queryRaw<{ code: string; balance: string; kind: string | null }[]>`
      SELECT ab.code, ab.balance::text AS balance, ma.kind::text AS kind
      FROM account_balances ab LEFT JOIN money_accounts ma ON ma."accountId" = ab.account_id
      WHERE ab.code IN ('1000', '1100', '1200', '2000', '2100', '2200') OR ma.id IS NOT NULL`,
    prisma.job.findMany({
      where: { status: { not: "CANCELLED" }, startDate: { gte: yearStart } },
      include: { service: true, client: true, ...jobFinanceSelect },
    }),
    prisma.jobSubmission.count({
      where: {
        status: { in: ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUIRED"] },
        nextFollowUpAt: { lt: new Date(today.getTime() + 86_400_000) },
        job: { status: { notIn: ["CLOSED", "CANCELLED"] }, ...scope },
      },
    }),
    prisma.jobDocument.count({
      where: { received: true, expiryDate: { not: null, lt: new Date(today.getTime() + 31 * 86_400_000) }, job: { status: { not: "CANCELLED" }, ...scope } },
    }),
    // Work done but not yet billed / paid / closed.
    prisma.job.findMany({
      where: { status: "COMPLETED", ...scope },
      select: { ...jobJourneySelect, jobNumber: true, completedAt: true, client: { select: { name: true } } },
      orderBy: { completedAt: "asc" },
    }),
    prisma.job.count({ where: { status: "CLOSED", closedAt: { gte: monthStart }, ...scope } }),
  ]);
  const [myJobs, financeInbox] = await Promise.all([
    prisma.job.findMany({
      where: {
        responsibleId: me.id,
        OR: [{ status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } }, { status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED"] } }],
      },
      select: { ...jobJourneySelect, jobNumber: true, dueDate: true, completedAt: true, client: { select: { name: true } } },
      orderBy: { dueDate: { sort: "asc", nulls: "last" } },
      take: 40,
    }),
    hasPermission(me.grant, "invoices.manage")
      ? prisma.job.findMany({
          where: { financeStatus: { in: ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] }, ...scope },
          select: { id: true, jobNumber: true, financeStatus: true, client: { select: { name: true } } },
          orderBy: { updatedAt: "asc" },
          take: 20,
        })
      : Promise.resolve([]),
  ]);

  const bal = (code: string) => Number(balances.find((b) => b.code === code)?.balance ?? 0);
  const cashOnHand = balances.filter((b) => b.kind === "CASH" || (b.code === "1000" && !b.kind)).reduce((s, b) => s + Number(b.balance), 0);
  const bankBalance = balances.filter((b) => b.kind === "BANK" || b.kind === "MOBILE_MONEY").reduce((s, b) => s + Number(b.balance), 0);
  const sla = activeJobs.map((j) => ({ j, s: slaState(j) }));
  const overdue = sla.filter((x) => x.s === "OVERDUE").map((x) => x.j);
  const dueToday = sla.filter((x) => x.s === "DUE_TODAY").map((x) => x.j);
  const docsPending = activeJobs.filter((j) => missingRequiredDocuments(j.documents).length > 0);

  const receivable = invoices.reduce((s, i) => s + Math.max(invoiceBalance(i), 0), 0);
  const unpaidCount = invoices.filter((i) => invoiceBalance(i) > 0.005).length;
  // --- The pipeline: request -> operations -> billing -> payment -> close ---
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(me.grant, p);
  const completed = completedJobs.map((j) => ({ j, f: journeyFactsOf(j) }));
  const toBill = completed.filter((x) => jobStep(x.f) === "billing");
  const toClose = completed.filter((x) => readyToClose(x.f));
  const unpaidInvoices = invoices.map((i) => ({ i, balance: invoiceBalance(i) })).filter((x) => x.balance > 0.005);
  const columns: PipelineColumn[] = [];
  if (can("requests.manage") || can("requests.approve")) {
    columns.push({
      step: 1,
      label: "New requests",
      who: "Manager",
      count: awaitingRequests.length,
      value: awaitingRequests.length ? "waiting for review / approval" : undefined,
      items: awaitingRequests.slice(0, 4).map((r) => ({
        href: `/service-requests/${r.id}`,
        title: `${r.requestNumber} · ${r.client.name}`,
        meta: `${r._count.lines} service${r._count.lines === 1 ? "" : "s"} · ${r.status.toLowerCase()} · ${formatDate(r.requestDate)}`,
        flag: r.priority === "URGENT" ? "red" : r.priority === "HIGH" ? "amber" : undefined,
      })),
      viewAll: "/service-requests?f=approval",
      empty: "No requests waiting.",
    });
  }
  if (can("jobs.view")) {
    columns.push({
      step: 2,
      label: "In operations",
      who: "Operations",
      count: activeJobs.length,
      value: overdue.length ? `${overdue.length} overdue · ${dueToday.length} due today` : dueToday.length ? `${dueToday.length} due today` : "on schedule",
      items: activeJobs.slice(0, 4).map((j) => {
        const s = slaState(j);
        return {
          href: `/jobs/${j.id}`,
          title: `${j.jobNumber} · ${j.client.name}`,
          meta: `${j.service.name}${j.dueDate ? ` · due ${formatDate(j.dueDate)}` : ""}`,
          flag: s === "OVERDUE" ? "red" : s === "DUE_TODAY" || missingRequiredDocuments(j.documents).length ? "amber" : undefined,
        };
      }),
      viewAll: "/jobs",
      empty: "No active jobs.",
    });
    const withFinance = completed.filter((x) => jobStep(x.f) === "finance");
    columns.push({
      step: 3,
      label: "Finance review",
      who: "Finance",
      count: withFinance.length,
      value: withFinance.length ? "sent, waiting or returned" : undefined,
      items: withFinance.slice(0, 4).map(({ j, f }) => ({
        href: `/jobs/${j.id}#handover`,
        title: `${j.jobNumber} · ${j.client.name}`,
        meta: f.financeStatus === "NOT_SUBMITTED" ? "not sent yet" : (f.financeStatus ?? "").replace(/_/g, " ").toLowerCase(),
        flag: f.financeStatus === "RETURNED" ? "red" : f.financeStatus === "NOT_SUBMITTED" ? "amber" : undefined,
      })),
      viewAll: "/finance/handover",
      empty: "Nothing with Finance.",
    });
    columns.push({
      step: 4,
      label: "To invoice",
      who: "Finance",
      count: toBill.length,
      value: (() => {
        const costs = toBill.reduce((s, x) => s + x.f.unbilled, 0);
        return !toBill.length ? undefined : costs > 0.005 ? `work done · ${formatCurrency(costs)} of costs to re-charge` : "work done, not billed yet";
      })(),
      items: toBill.slice(0, 4).map(({ j, f }) => ({
        href: `/jobs/${j.id}#billing`,
        title: `${j.jobNumber} · ${j.client.name}`,
        meta: f.draftLines ? "draft invoice -- issue it" : `completed ${formatDate(j.completedAt)}`,
      })),
      viewAll: "/jobs?f=billing",
      empty: "Nothing waiting to be invoiced.",
    });
  }
  if (can("invoices.view")) {
    columns.push({
      step: 5,
      label: "Awaiting payment",
      who: "Finance",
      count: unpaidInvoices.length,
      value: unpaidInvoices.length ? `${formatCurrency(receivable)} receivable` : undefined,
      items: unpaidInvoices.slice(0, 4).map(({ i, balance }) => ({
        href: `/invoices/${i.id}`,
        title: `${i.invoiceNumber} · ${i.client.name}`,
        meta: `${formatCurrency(balance)} due ${formatDate(i.dueDate)}`,
        flag: i.dueDate < today ? "red" : undefined,
      })),
      viewAll: "/invoices?f=unpaid",
      empty: "Every issued invoice is paid.",
    });
  }
  if (can("jobs.view")) {
    columns.push({
      step: 6,
      label: "Ready to close",
      who: "Finance",
      count: toClose.length,
      value: toClose.length ? "done, billed and paid" : undefined,
      items: toClose.slice(0, 4).map(({ j, f }) => ({ href: `/jobs/${j.id}`, title: `${j.jobNumber} · ${j.client.name}`, meta: `${formatCurrency(f.invoiced)} paid` })),
      viewAll: "/jobs?f=closing",
      empty: "Nothing to close.",
    });
    columns.push({
      step: 7,
      label: "Closed",
      who: "Manager",
      count: closedThisMonth,
      value: "this month",
      items: [],
      viewAll: "/jobs?f=closed",
      empty: "Finished jobs appear here.",
    });
  }

  const yearRows = yearJobs.map((j) => ({ j, f: financialsOf(j) }));
  const yearTotal = summarize(yearRows.map((r) => r.f));
  const byService = SERVICE_CATEGORIES.map((c) => ({ c, ...summarize(yearRows.filter((r) => r.j.service.category === c).map((r) => r.f)) })).filter((r) => r.revenue > 0 || r.costs > 0);
  const maxRevenue = Math.max(1, ...byService.map((r) => r.revenue));
  const clientTotals = new Map<string, { name: string; rows: { invoiced: number; costs: number }[] }>();
  for (const r of yearRows) {
    const e = clientTotals.get(r.j.clientId) ?? { name: r.j.client.name, rows: [] };
    e.rows.push(r.f);
    clientTotals.set(r.j.clientId, e);
  }
  const topClients = [...clientTotals.entries()].map(([id, e]) => ({ id, name: e.name, ...summarize(e.rows) })).sort((a, b) => b.revenue - a.revenue).slice(0, 5);

  // Highlight the pipeline steps this person acts on (not for Admins, who do everything).
  const STEP_PERMISSION: Record<string, Parameters<typeof hasPermission>[1]> = {
    "New requests": "requests.approve",
    "In operations": "jobs.manage",
    "To invoice": "invoices.manage",
    "Awaiting payment": "payments.record",
    "Finance review": "invoices.manage",
    "Ready to close": "invoices.manage",
  };
  if (!isFullAccessRole(me.role)) for (const c of columns) c.mine = !!STEP_PERMISSION[c.label] && can(STEP_PERMISSION[c.label]);

  const queueCounts = Object.fromEntries((Object.keys(OPERATION_QUEUES) as OperationQueue[]).map((k) => [k, 0])) as Record<OperationQueue, number>;
  for (const j of activeJobs) {
    for (const q of operationQueues({ serviceCode: j.service.code, category: j.service.category, details: detailsOf(j.details), currentStage: j.stages[0]?.name ?? null })) queueCounts[q] += 1;
  }
  const activeCustomers = can("clients.view") ? await prisma.client.count({ where: { stage: "ACTIVE" } }) : null;

  // --- My work today: the few things this person should do, most urgent first ---
  type Todo = { key: string; href: string; what: string; where: string; why?: string; tone?: "red" | "amber"; rank: number };
  const todos: Todo[] = [];
  const soon = new Date(today.getTime() + 3 * 86_400_000); // due today, tomorrow or the day after
  for (const j of myJobs) {
    let next = jobNextAction(journeyFactsOf(j));
    if (!next || next.who === "Finance") continue;
    // Only an Operations Manager sends a job to Finance: officers wait for that review.
    if (j.status === "COMPLETED" && !can("jobs.supervise")) {
      if (j.financeStatus !== "RETURNED") continue;
      next = { ...next, label: "Fix what Finance asked -- your manager sends it again" };
    }
    const late = j.dueDate && j.dueDate < today && j.status !== "COMPLETED";
    const dueToday = j.dueDate && !late && j.dueDate < new Date(today.getTime() + 86_400_000);
    todos.push({
      key: `job-${j.id}`,
      href: `/jobs/${j.id}${next.href ?? ""}`,
      what: next.label,
      where: `${j.jobNumber} · ${j.client.name}`,
      why: j.financeStatus === "RETURNED" ? "Returned by Finance" : late ? `Overdue since ${formatDate(j.dueDate)}` : dueToday ? "Due today" : j.dueDate ? `Due ${formatDate(j.dueDate)}` : undefined,
      tone: j.financeStatus === "RETURNED" || late ? "red" : dueToday ? "amber" : undefined,
      rank: j.financeStatus === "RETURNED" || late ? 0 : dueToday ? 1 : 3,
    });
  }
  // Operations Managers: completed jobs waiting for their review and hand-over.
  if (can("jobs.supervise")) {
    for (const { j, f } of completed) {
      if (f.financeStatus !== "NOT_SUBMITTED" && f.financeStatus !== "RETURNED") continue;
      if (myJobs.some((m) => m.id === j.id)) continue;
      todos.push({
        key: `review-${j.id}`,
        href: `/jobs/${j.id}#handover`,
        what: f.financeStatus === "RETURNED" ? "Correct and send back to Finance" : "Review the completed job and send it to Finance",
        where: `${j.jobNumber} · ${j.client.name}`,
        why: f.financeStatus === "RETURNED" ? "Returned by Finance" : j.completedAt ? `Completed ${formatDate(j.completedAt)}` : undefined,
        tone: f.financeStatus === "RETURNED" ? "red" : "amber",
        rank: f.financeStatus === "RETURNED" ? 0 : 1,
      });
    }
  }
  for (const t of myTasks) {
    if (!t.dueDate || t.dueDate >= soon || t.job.status === "COMPLETED") continue;
    const late = t.dueDate < today;
    todos.push({
      key: `task-${t.id}`,
      href: `/jobs/${t.jobId}#tasks`,
      what: t.title,
      where: t.job.jobNumber,
      why: late ? `Task overdue since ${formatDate(t.dueDate)}` : `Task due ${formatDate(t.dueDate)}`,
      tone: late ? "red" : "amber",
      rank: late ? 0 : 2,
    });
  }
  for (const j of financeInbox) {
    todos.push({
      key: `fin-${j.id}`,
      href: `/jobs/${j.id}#handover`,
      what: j.financeStatus === "AMENDMENT_REQUESTED" ? "Decide on a charge change" : "Check the job Operations sent",
      where: `${j.jobNumber} · ${j.client.name}`,
      why: "Waiting for Finance",
      tone: "amber",
      rank: 1,
    });
  }
  if (can("invoices.manage")) {
    for (const { j, f } of toBill.slice(0, 10)) {
      todos.push({ key: `bill-${j.id}`, href: `/jobs/${j.id}#billing`, what: jobNextAction(f)?.label ?? "Invoice the customer", where: `${j.jobNumber} · ${j.client.name}`, why: "Accepted by Finance", rank: 2 });
    }
  }
  if (can("requests.approve")) {
    for (const r of awaitingRequests.slice(0, 10)) {
      todos.push({ key: `sr-${r.id}`, href: `/service-requests/${r.id}`, what: "Approve the customer's request", where: `${r.requestNumber} · ${r.client.name}`, why: r.priority === "URGENT" ? "Urgent" : undefined, tone: r.priority === "URGENT" ? "red" : undefined, rank: r.priority === "URGENT" ? 0 : 2 });
    }
  }
  if (canApprove) {
    for (const e of pendingExpenses) {
      todos.push({ key: `exp-${e.id}`, href: `/expenses/${e.id}`, what: `Approve a cost: ${e.description}`, where: formatCurrency(e.amount.toString()), why: "Waiting for approval", tone: "amber", rank: 1 });
    }
  }
  // Expense requests: each step goes to whoever takes it (never the requester for checks).
  const requestTodo: { where: Prisma.ExpenseRequestWhereInput; show: boolean; what: string; tone?: "amber"; rank: number }[] = [
    { where: { status: "SUBMITTED", requestedById: { not: me.id } }, show: canApprove, what: "Approve a money request", tone: "amber", rank: 1 },
    { where: { status: "APPROVED", requestedById: { not: me.id } }, show: can("expenses.pay"), what: "Pay a money request", tone: "amber", rank: 1 },
    { where: { status: "SPENT_SUBMITTED", requestedById: { not: me.id } }, show: canApprove, what: "Verify the receipts", rank: 2 },
    { where: { status: "VERIFIED" }, show: can("expenses.pay"), what: "Settle a staff advance", rank: 2 },
    { where: { status: "RETURNED", requestedById: me.id }, show: true, what: "Correct your money request", tone: "amber", rank: 0 },
    { where: { status: "PAID", requestedById: me.id }, show: true, what: "Confirm you received the money", tone: "amber", rank: 1 },
    { where: { status: "RECEIVED", requestedById: me.id }, show: true, what: "Record what you spent and attach receipts", rank: 2 },
  ];
  const requestRows = await Promise.all(
    requestTodo.map((t) =>
      t.show ? prisma.expenseRequest.findMany({ where: t.where, orderBy: { updatedAt: "asc" }, take: 10, select: { id: true, requestNumber: true, amount: true, job: { select: { jobNumber: true } } } }) : Promise.resolve([]),
    ),
  );
  requestTodo.forEach((t, i) => {
    for (const r of requestRows[i]) {
      todos.push({ key: `er-${r.id}-${i}`, href: `/expense-requests/${r.id}`, what: t.what, where: `${r.requestNumber} · ${r.job.jobNumber} · ${formatCurrency(r.amount.toString())}`, tone: t.tone, rank: t.rank });
    }
  });
  todos.sort((a, b) => a.rank - b.rank);
  const role = roleSummary(me.grant, me.profileName);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">Welcome, {me.name.split(" ")[0]}</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
          <span className="rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">{me.profileName ?? "Staff"}</span>
          <span className="text-zinc-400">· {formatDate(new Date())}</span>
          {can("reports.operational") && (
            <Link href="/overview" className="ml-auto rounded-md border border-zinc-300 px-3 py-1 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
              Operations summary →
            </Link>
          )}
        </p>
      </div>

      <details className="group mb-6 rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-5 py-3 text-sm [&::-webkit-details-marker]:hidden">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="text-zinc-400 transition-transform group-open:rotate-90">
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          <span className="font-semibold text-zinc-900 dark:text-zinc-50">My role: {role.title}</span>
          <span className="text-zinc-500">
            -- {role.jobTypes} · {role.scope.toLowerCase()}
          </span>
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-zinc-100 px-5 py-4 text-sm md:grid-cols-2 dark:border-zinc-800">
          <div>
            <p className="mb-1 font-medium text-zinc-800 dark:text-zinc-200">What you can do</p>
            {role.can.length ? (
              <ul className="list-disc pl-5 text-zinc-700 dark:text-zinc-300">
                {role.can.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-zinc-500">View only.</p>
            )}
          </div>
          {role.handsOff.length > 0 && (
            <div>
              <p className="mb-1 font-medium text-zinc-800 dark:text-zinc-200">Where your work goes next</p>
              <ul className="list-disc pl-5 text-zinc-700 dark:text-zinc-300">
                {role.handsOff.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>

      <section className="mb-8 rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">My work today</h2>
          <span className="text-sm text-zinc-500">{todos.length === 0 ? "Nothing waiting for you" : `${todos.length} thing${todos.length === 1 ? "" : "s"} to do`}</span>
        </div>
        {todos.length === 0 ? (
          <p className="px-5 py-6 text-sm text-zinc-500">
            You&apos;re up to date.{" "}
            {can("requests.manage") && (
              <Link href="/work/new" className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                Open new work
              </Link>
            )}
          </p>
        ) : (
          <ol className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {todos.slice(0, 15).map((t) => (
              <li key={t.key}>
                <Link href={t.href} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-50">{t.what} →</span>
                    <span className="block text-xs text-zinc-500">{t.where}</span>
                  </span>
                  {t.why && (
                    <span
                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                        t.tone === "red"
                          ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                          : t.tone === "amber"
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                            : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      {t.why}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ol>
        )}
        {todos.length > 15 && <p className="border-t border-zinc-100 px-5 py-2 text-xs text-zinc-500 dark:border-zinc-800">+ {todos.length - 15} more -- finish these first.</p>}
      </section>

      <details className="group" open={false}>
        <summary className="mb-4 flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300 [&::-webkit-details-marker]:hidden">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="text-zinc-400 transition-transform group-open:rotate-90">
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          Company overview
          <span className="font-normal text-zinc-500">-- the whole pipeline, numbers and reports</span>
        </summary>
      <Pipeline columns={columns} />

      {can("jobs.view") && (
        <>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Operations in progress</h2>
          <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            {activeCustomers !== null && <Tile href="/clients" label="Active customers" value={activeCustomers} />}
            <Tile href="/jobs?op=customs" label={OPERATION_QUEUES.customs} value={queueCounts.customs} />
            <Tile href="/jobs?op=exemption" label={OPERATION_QUEUES.exemption} value={queueCounts.exemption} />
            <Tile href="/jobs?op=air" label={`✈ ${OPERATION_QUEUES.air}`} value={queueCounts.air} />
            <Tile href="/jobs?op=sea" label={`⚓ ${OPERATION_QUEUES.sea}`} value={queueCounts.sea} />
            <Tile href="/jobs?op=transport" label={OPERATION_QUEUES.transport} value={queueCounts.transport} />
            {queueCounts.noroute > 0 && <Tile href="/jobs?op=noroute" label="Freight jobs without a route" value={queueCounts.noroute} tone="amber" />}
          </div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Needs attention</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
            <Tile href="/jobs?f=overdue" label="Overdue jobs" value={overdue.length} tone={overdue.length ? "red" : undefined} />
            <Tile href="/jobs?f=today" label="Due today" value={dueToday.length} tone={dueToday.length ? "amber" : undefined} />
            <Tile href="/jobs" label="Missing documents" value={docsPending.length} tone={docsPending.length ? "amber" : undefined} />
            <Tile href="/reminders" label="Follow-ups due" value={followUpsDue} tone={followUpsDue ? "red" : undefined} />
            <Tile href="/reminders" label="Documents expiring (30d)" value={docsExpiring} tone={docsExpiring ? "amber" : undefined} />
          </div>
        </>
      )}

      {isManager && (
        <>
          <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-wide text-zinc-500">Finance</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
            <StatCard label={`Revenue ${today.getFullYear()}`} value={formatCurrency(yearTotal.revenue)} hint="invoiced on this year's jobs" />
            <StatCard label="Gross profit" value={formatCurrency(yearTotal.grossProfit)} hint={yearTotal.marginPercent !== null ? `${yearTotal.marginPercent}% margin` : undefined} />
            <StatCard label="Cash & bank" value={formatCurrency(cashOnHand + bankBalance)} hint={`cash ${formatCurrency(cashOnHand)}`} />
            <StatCard label="Receivables" value={formatCurrency(receivable)} hint={`${unpaidCount} unpaid invoice${unpaidCount === 1 ? "" : "s"}`} />
            <StatCard label="Payables" value={formatCurrency(bal("2000"))} hint="owed to suppliers" />
            <StatCard label="Client advances" value={formatCurrency(bal("2100"))} hint="deposits not yet used" />
          </div>
        </>
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Overdue &amp; due today</h2>
            <Link href="/jobs?f=overdue" className="text-sm text-brand-600 hover:underline">All overdue</Link>
          </div>
          {overdue.length + dueToday.length === 0 ? (
            <EmptyState message="Nothing overdue or due today." />
          ) : (
            <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
              {[...overdue, ...dueToday].slice(0, 8).map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <Link href={`/jobs/${j.id}`} className="text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50">{j.jobNumber}</Link>
                    <p className="text-xs text-zinc-500">{j.client.name} · {j.service.name} · {j.responsible?.name ?? "unassigned"}</p>
                  </div>
                  <div className="text-right">
                    <Badge status={slaState(j)} />
                    <p className="mt-0.5 text-xs text-zinc-500">due {formatDate(j.dueDate)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">My tasks</h2>
          {myTasks.length === 0 ? (
            <EmptyState message="No open tasks assigned to you." />
          ) : (
            <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
              {myTasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm text-zinc-900 dark:text-zinc-50">{t.title}</p>
                    <Link href={`/jobs/${t.jobId}`} className="text-xs text-zinc-500 hover:underline">{t.job.jobNumber}</Link>
                  </div>
                  <p className={`text-xs ${t.dueDate && t.dueDate < today ? "font-medium text-red-600" : "text-zinc-500"}`}>due {formatDate(t.dueDate)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {isManager && (
          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Revenue &amp; profit by service ({today.getFullYear()})</h2>
            {byService.length === 0 ? (
              <EmptyState message="No invoiced jobs this year yet." />
            ) : (
              <ul className="flex flex-col gap-3">
                {byService.map((r) => (
                  <li key={r.c}>
                    <div className="flex justify-between text-sm">
                      <span className="text-zinc-700 dark:text-zinc-300">{SERVICE_CATEGORY_LABELS[r.c]}</span>
                      <span className="text-zinc-500">
                        {formatCurrency(r.revenue)} · <span className={r.grossProfit < 0 ? "text-red-600" : "text-emerald-600"}>{formatCurrency(r.grossProfit)}</span>
                        {r.marginPercent !== null && ` (${r.marginPercent}%)`}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded bg-zinc-100 dark:bg-zinc-800">
                      <div className="h-2 rounded bg-brand-600" style={{ width: `${(r.revenue / maxRevenue) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/reports" className="mt-4 inline-block text-sm text-brand-600 hover:underline">Full profitability report →</Link>
          </Card>
        )}

        {isManager && (
          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Top clients ({today.getFullYear()})</h2>
            {topClients.length === 0 ? (
              <EmptyState message="No invoiced jobs this year yet." />
            ) : (
              <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {topClients.map((c) => (
                  <li key={c.id} className="flex items-center justify-between py-2 text-sm">
                    <Link href={`/clients/${c.id}`} className="text-zinc-900 hover:underline dark:text-zinc-50">{c.name}</Link>
                    <span className="text-zinc-500">
                      {formatCurrency(c.revenue)} · profit {formatCurrency(c.grossProfit)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {canApprove && pendingExpenses.length > 0 && (
          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Expenses awaiting approval</h2>
            <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
              {pendingExpenses.map((e) => (
                <li key={e.id} className="flex items-center justify-between py-2">
                  <Link href={`/expenses/${e.id}`} className="text-sm text-zinc-900 hover:underline dark:text-zinc-50">{e.description}</Link>
                  <span className="text-sm text-zinc-500">{formatCurrency(e.amount.toString())}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      </details>
    </div>
  );
}

function Tile({ href, label, value, tone }: { href: string; label: string; value: number; tone?: "red" | "amber" }) {
  return (
    <Link href={href} className="rounded-lg border border-zinc-200 bg-white p-4 transition-colors hover:border-brand-500 dark:border-zinc-800 dark:bg-zinc-950">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone === "red" ? "text-red-600" : tone === "amber" ? "text-amber-600" : "text-zinc-900 dark:text-zinc-50"}`}>{value}</p>
    </Link>
  );
}
