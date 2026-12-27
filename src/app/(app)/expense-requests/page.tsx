import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { expenseRequestScopeWhere, requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { formatCurrency, formatDate } from "@/lib/format";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { REQUEST_STATUS_LABELS, type RequestStatus } from "@/lib/expense-request-rules";
import type { Prisma } from "@/generated/prisma/client";

type Tab = { key: string; label: string; where: Prisma.ExpenseRequestWhereInput; show: boolean };

export default async function ExpenseRequestsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await requirePermission("expenses.create", "expenses.approve", "expenses.pay");
  const approver = hasPermission(me.grant, "expenses.approve");
  const payer = hasPermission(me.grant, "expenses.pay");
  // Each person's own queue first: approvals, payments, receipts, settlements.
  const all: Tab[] = [
    { key: "approve", label: "To approve", where: { status: "SUBMITTED", requestedById: { not: me.id } }, show: approver },
    { key: "pay", label: "To pay", where: { status: "APPROVED", requestedById: { not: me.id } }, show: payer },
    { key: "verify", label: "Receipts to verify", where: { status: "SPENT_SUBMITTED", requestedById: { not: me.id } }, show: approver },
    { key: "settle", label: "To settle", where: { status: "VERIFIED" }, show: payer },
    { key: "mine", label: "My requests", where: { requestedById: me.id }, show: true },
    { key: "open", label: "All open", where: { status: { notIn: ["CLOSED", "REJECTED", "CANCELLED"] } }, show: true },
    { key: "all", label: "All", where: {}, show: true },
  ];
  const tabs = all.filter((t) => t.show);
  const scope = expenseRequestScopeWhere(me);
  const counts = await Promise.all(tabs.map((t) => prisma.expenseRequest.count({ where: { AND: [scope, t.where] } })));
  const { tab } = await searchParams;
  const active = tabs.find((t) => t.key === tab) ?? tabs.find((t, i) => counts[i] > 0 && t.key !== "all" && t.key !== "open") ?? tabs.find((t) => t.key === "mine")!;
  const requests = await prisma.expenseRequest.findMany({
    where: { AND: [scope, active.where] },
    orderBy: { updatedAt: "desc" },
    take: 200,
    include: { job: { select: { jobNumber: true, client: { select: { name: true } } } }, requestedBy: { select: { name: true } } },
  });

  return (
    <div>
      <PageHeader title="Expense requests" description="Money for a job: approved by Operations, paid by Finance, settled with receipts." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Expense request lists">
        {tabs.map((t, i) => (
          <Link
            key={t.key}
            href={`/expense-requests?tab=${t.key}`}
            className={`rounded-full border px-3 py-1 text-sm ${t.key === active.key ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
          >
            {t.label} <span className="opacity-75">({counts[i]})</span>
          </Link>
        ))}
      </nav>
      {requests.length === 0 ? (
        <EmptyState message="Nothing here. Officers ask for money from the job page (Money for this job → Request money)." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Request</th>
                <th className="px-4 py-3 font-medium">Job</th>
                <th className="px-4 py-3 font-medium">For</th>
                <th className="px-4 py-3 font-medium">Officer</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3">
                    <Link href={`/expense-requests/${r.id}`} className="font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                      {r.requestNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {r.job.jobNumber}
                    <span className="block text-xs text-zinc-500">{r.job.client.name}</span>
                  </td>
                  <td className="px-4 py-3 text-zinc-700 dark:text-zinc-300">{r.purpose}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{r.requestedBy.name}</td>
                  <td className="px-4 py-3 text-right font-medium">{formatCurrency(r.amount.toString())}</td>
                  <td className="px-4 py-3" title={REQUEST_STATUS_LABELS[r.status as RequestStatus]}>
                    <Badge status={r.status} />
                  </td>
                  <td className="px-4 py-3 text-zinc-500">{formatDate(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
