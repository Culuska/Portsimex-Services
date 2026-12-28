import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { grantFor } from "@/lib/permission-catalog";
import { isSuperAdmin } from "@/lib/roles";
import { roleSummary } from "@/lib/role-summary";
import { slaState } from "@/lib/job-rules";
import { invoiceBalance } from "@/lib/invoices";
import { formatCurrency, formatDate } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const ACTIVE = ["OPEN", "IN_PROGRESS", "WAITING"] as const;
const WITH_FINANCE = ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] as const;
const th = "px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-zinc-500";
const td = "px-3 py-2 text-sm";

function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

// Operations summary: the whole company at a glance -- requests, every
// service, Finance, and the team with their roles and workload.
export default async function OverviewPage() {
  const me = await requirePermission("reports.operational");
  const now = new Date();
  const monthStart = startOfMonth(now);

  const [requestsWaiting, jobs, closedMonth, toApprove, toPay, invoices, staff, tasks, openMoney, lastSeen, profiles] = await Promise.all([
    prisma.serviceRequest.count({ where: { status: { in: ["SUBMITTED", "REVIEWED", "QUOTED"] } } }),
    prisma.job.findMany({
      where: { OR: [{ status: { in: [...ACTIVE] } }, { status: "COMPLETED" }, { completedAt: { gte: monthStart } }] },
      select: { id: true, status: true, dueDate: true, completedAt: true, financeStatus: true, responsibleId: true, service: { select: { id: true, name: true } } },
    }),
    prisma.job.findMany({ where: { status: "CLOSED", closedAt: { gte: monthStart } }, select: { service: { select: { id: true, name: true } } } }),
    prisma.expenseRequest.count({ where: { status: "SUBMITTED" } }),
    prisma.expenseRequest.count({ where: { status: "APPROVED" } }),
    prisma.invoice.findMany({ where: { status: { notIn: ["DRAFT", "CANCELLED"] } }, include: { items: true, payments: true } }),
    prisma.user.findMany({
      where: { active: true, role: { in: ["ADMIN", "SUPERVISOR", "STAFF"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, jobTitle: true, accessProfile: { select: { name: true, permissions: true, jobCategories: true, assignedJobsOnly: true, approvalLimit: true } } },
    }),
    prisma.jobTask.groupBy({ by: ["assigneeId"], where: { status: { in: ["TODO", "IN_PROGRESS"] }, assigneeId: { not: null }, job: { status: { in: [...ACTIVE, "COMPLETED"] } } }, _count: { _all: true } }),
    prisma.expenseRequest.groupBy({ by: ["requestedById"], where: { status: { notIn: ["CLOSED", "CANCELLED", "REJECTED"] } }, _count: { _all: true } }),
    prisma.auditLog.groupBy({ by: ["actorId"], where: { actorId: { not: null } }, _max: { createdAt: true } }),
    prisma.accessProfile.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, description: true, permissions: true, jobCategories: true, assignedJobsOnly: true, approvalLimit: true, users: { where: { active: true }, select: { name: true } } } }),
  ]);

  const active = jobs.filter((j) => (ACTIVE as readonly string[]).includes(j.status));
  const overdue = active.filter((j) => slaState(j) === "OVERDUE");
  const completed = jobs.filter((j) => j.status === "COMPLETED");
  const notSent = completed.filter((j) => j.financeStatus === "NOT_SUBMITTED" || j.financeStatus === "RETURNED");
  const withFinance = completed.filter((j) => (WITH_FINANCE as readonly string[]).includes(j.financeStatus));
  const toInvoice = completed.filter((j) => j.financeStatus === "ACCEPTED");
  const unpaid = invoices.map((i) => invoiceBalance(i)).filter((b) => b > 0.005);
  const overdueInvoices = invoices.filter((i) => invoiceBalance(i) > 0.005 && i.dueDate < now).length;
  const doneThisMonth = jobs.filter((j) => j.completedAt && j.completedAt >= monthStart).length;

  // One row per service that has any work.
  type Row = { name: string; active: number; overdue: number; waiting: number; notSent: number; withFinance: number; toInvoice: number; doneMonth: number; closedMonth: number };
  const rows = new Map<string, Row>();
  const row = (s: { id: string; name: string }) => {
    if (!rows.has(s.id)) rows.set(s.id, { name: s.name, active: 0, overdue: 0, waiting: 0, notSent: 0, withFinance: 0, toInvoice: 0, doneMonth: 0, closedMonth: 0 });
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
      if (j.financeStatus === "NOT_SUBMITTED" || j.financeStatus === "RETURNED") r.notSent++;
      else if ((WITH_FINANCE as readonly string[]).includes(j.financeStatus)) r.withFinance++;
      else if (j.financeStatus === "ACCEPTED") r.toInvoice++;
    }
    if (j.completedAt && j.completedAt >= monthStart) r.doneMonth++;
  }
  for (const j of closedMonth) row(j.service).closedMonth++;
  const serviceRows = [...rows.values()].sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));

  const taskCount = new Map(tasks.map((t) => [t.assigneeId, t._count._all]));
  const moneyCount = new Map(openMoney.map((m) => [m.requestedById, m._count._all]));
  const team = staff.map((u) => {
    const p = u.accessProfile;
    const grant = grantFor(u.role, p ? { permissions: p.permissions, jobCategories: p.jobCategories, assignedJobsOnly: p.assignedJobsOnly, approvalLimit: p.approvalLimit === null ? null : Number(p.approvalLimit) } : null);
    const role = roleSummary(grant, u.jobTitle?.trim() || p?.name || (u.role === "SUPERVISOR" ? "Supervisor" : null));
    const mine = active.filter((j) => j.responsibleId === u.id);
    return {
      id: u.id,
      name: u.name,
      role,
      active: mine.length,
      overdue: mine.filter((j) => slaState(j) === "OVERDUE").length,
      toSend: notSent.filter((j) => j.responsibleId === u.id).length,
      tasks: taskCount.get(u.id) ?? 0,
      money: moneyCount.get(u.id) ?? 0,
      lastSeen: lastSeen.find((x) => x.actorId === u.id)?._max.createdAt ?? null,
    };
  });
  const unassigned = active.filter((j) => !j.responsibleId).length;
  const canSeeUsers = isSuperAdmin(me.role);

  const tiles: { label: string; value: string; href: string; tone?: "red" | "amber" }[] = [
    { label: "Requests waiting", value: String(requestsWaiting), href: "/service-requests?f=approval", tone: requestsWaiting ? "amber" : undefined },
    { label: "Jobs in progress", value: String(active.length), href: "/jobs" },
    { label: "Overdue jobs", value: String(overdue.length), href: "/jobs?f=overdue", tone: overdue.length ? "red" : undefined },
    { label: "Not assigned", value: String(unassigned), href: "/jobs", tone: unassigned ? "amber" : undefined },
    { label: "Done, not sent to Finance", value: String(notSent.length), href: "/jobs?f=billing", tone: notSent.length ? "amber" : undefined },
    { label: "With Finance", value: String(withFinance.length), href: "/finance/handover" },
    { label: "To invoice", value: String(toInvoice.length), href: "/jobs?f=billing" },
    { label: "Money requests to approve", value: String(toApprove), href: "/expense-requests", tone: toApprove ? "amber" : undefined },
    { label: "Money requests to pay", value: String(toPay), href: "/expense-requests", tone: toPay ? "amber" : undefined },
    { label: "Unpaid invoices", value: `${unpaid.length} · ${formatCurrency(unpaid.reduce((s, b) => s + b, 0))}`, href: "/invoices?f=unpaid", tone: overdueInvoices ? "red" : undefined },
    { label: "Completed this month", value: String(doneThisMonth), href: "/jobs?f=all" },
    { label: "Closed this month", value: String(closedMonth.length), href: "/jobs?f=closed" },
  ];

  return (
    <div>
      <PageHeader title="Operations summary" description={`Everything in hand today, by service and by person · ${formatDate(now)}`} />

      <div className="mb-8 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {tiles.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className={`rounded-lg border bg-white p-4 hover:shadow-sm dark:bg-zinc-950 ${t.tone === "red" ? "border-red-300 dark:border-red-900" : t.tone === "amber" ? "border-amber-300 dark:border-amber-900" : "border-zinc-200 dark:border-zinc-800"}`}
          >
            <p className="text-xs text-zinc-500">{t.label}</p>
            <p className={`mt-1 text-xl font-semibold ${t.tone === "red" ? "text-red-700 dark:text-red-400" : "text-zinc-900 dark:text-zinc-50"}`}>{t.value}</p>
          </Link>
        ))}
      </div>

      <Card className="mb-8 overflow-x-auto p-0">
        <h2 className="px-4 pt-4 font-semibold text-zinc-900 dark:text-zinc-50">By service</h2>
        {serviceRows.length === 0 ? (
          <p className="px-4 pb-4 pt-2 text-sm text-zinc-500">No work in hand.</p>
        ) : (
          <table className="mt-2 w-full min-w-[760px]">
            <thead className="border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className={th}>Service</th>
                <th className={th}>In progress</th>
                <th className={th}>Overdue</th>
                <th className={th}>Waiting</th>
                <th className={th}>Done, not sent</th>
                <th className={th}>With Finance</th>
                <th className={th}>To invoice</th>
                <th className={th}>Completed this month</th>
                <th className={th}>Closed this month</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {serviceRows.map((r) => (
                <tr key={r.name}>
                  <td className={`${td} font-medium text-zinc-900 dark:text-zinc-50`}>{r.name}</td>
                  <td className={td}>{r.active}</td>
                  <td className={`${td} ${r.overdue ? "font-semibold text-red-700 dark:text-red-400" : ""}`}>{r.overdue}</td>
                  <td className={td}>{r.waiting}</td>
                  <td className={`${td} ${r.notSent ? "text-amber-700 dark:text-amber-400" : ""}`}>{r.notSent}</td>
                  <td className={td}>{r.withFinance}</td>
                  <td className={td}>{r.toInvoice}</td>
                  <td className={td}>{r.doneMonth}</td>
                  <td className={td}>{r.closedMonth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card className="mb-8 overflow-x-auto p-0">
        <h2 className="px-4 pt-4 font-semibold text-zinc-900 dark:text-zinc-50">Team</h2>
        <p className="px-4 text-sm text-zinc-500">Each person, their role and what they have in hand. Click a name to see their jobs.</p>
        <table className="mt-2 w-full min-w-[860px]">
          <thead className="border-b border-zinc-200 dark:border-zinc-800">
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Role</th>
              <th className={th}>Handles</th>
              <th className={th}>Jobs in progress</th>
              <th className={th}>Overdue</th>
              <th className={th}>Done, not sent</th>
              <th className={th}>Open tasks</th>
              <th className={th}>Open money requests</th>
              <th className={th}>Last active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {team.map((t) => (
              <tr key={t.id}>
                <td className={td}>
                  <Link href={`/jobs?f=active&who=${t.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                    {t.name}
                  </Link>
                  {canSeeUsers && (
                    <Link href={`/users/${t.id}`} className="ml-2 text-xs text-zinc-500 hover:underline">
                      access
                    </Link>
                  )}
                </td>
                <td className={td}>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">{t.role.title}</span>
                </td>
                <td className={`${td} text-zinc-600 dark:text-zinc-400`}>
                  {t.role.jobTypes}
                  {t.role.scope === "Only the jobs given to you" ? <span className="block text-xs text-zinc-500">only jobs given to them</span> : null}
                </td>
                <td className={td}>{t.active}</td>
                <td className={`${td} ${t.overdue ? "font-semibold text-red-700 dark:text-red-400" : ""}`}>{t.overdue}</td>
                <td className={`${td} ${t.toSend ? "text-amber-700 dark:text-amber-400" : ""}`}>{t.toSend}</td>
                <td className={td}>{t.tasks}</td>
                <td className={td}>{t.money}</td>
                <td className={`${td} text-zinc-500`}>{t.lastSeen ? formatDate(t.lastSeen) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Roles -- who does what</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {profiles
          .filter((p) => p.users.length > 0)
          .map((p) => {
            const r = roleSummary(grantFor("STAFF", { permissions: p.permissions, jobCategories: p.jobCategories, assignedJobsOnly: p.assignedJobsOnly, approvalLimit: p.approvalLimit === null ? null : Number(p.approvalLimit) }), p.name);
            return (
              <Card key={p.id}>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-zinc-900 dark:text-zinc-50">{p.name}</h3>
                  <span className="whitespace-nowrap text-xs text-zinc-500">
                    {p.users.length} {p.users.length === 1 ? "person" : "people"}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">{p.users.map((u) => u.name).join(", ")}</p>
                <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
                  {r.jobTypes} · {r.scope.toLowerCase()}
                </p>
                <ul className="mt-2 list-disc pl-5 text-sm text-zinc-700 dark:text-zinc-300">
                  {r.can.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </Card>
            );
          })}
      </div>
    </div>
  );
}
