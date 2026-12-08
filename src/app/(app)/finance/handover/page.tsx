import Link from "next/link";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { jobScopeWhere, requirePermission } from "@/lib/session";
import { formatCurrency, formatDate } from "@/lib/format";
import { jobFinanceSelect, financialsOf } from "@/lib/jobs";
import { FINANCE_STATUS_LABEL, readServiceCharges, type FinanceStatus } from "@/lib/handover-rules";
import { EmptyState, PageHeader } from "@/components/ui";

// Finance's inbox: every job Operations has sent, from "waiting" to
// "accepted -- invoice it", in one place.
const TABS = [
  { key: "waiting", label: "Waiting for Finance", statuses: ["PENDING_REVIEW"] },
  { key: "checking", label: "Being checked", statuses: ["UNDER_REVIEW"] },
  { key: "changes", label: "Charge changes", statuses: ["AMENDMENT_REQUESTED"] },
  { key: "invoice", label: "Accepted -- to invoice", statuses: ["ACCEPTED"] },
  { key: "returned", label: "Returned to Operations", statuses: ["RETURNED"] },
] as const satisfies readonly { key: string; label: string; statuses: readonly FinanceStatus[] }[];
type TabKey = (typeof TABS)[number]["key"];

export default async function FinanceHandoverPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await requirePermission("invoices.manage", "finance.view");
  const { tab: raw } = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === raw) ? (raw as TabKey) : "waiting";
  const current = TABS.find((t) => t.key === tab)!;
  const scope = jobScopeWhere(me);

  const counts = await Promise.all(TABS.map((t) => prisma.job.count({ where: { ...scope, financeStatus: { in: [...t.statuses] } } })));
  const where: Prisma.JobWhereInput = { ...scope, financeStatus: { in: [...current.statuses] } };
  const jobs = await prisma.job.findMany({
    where,
    take: 200,
    orderBy: { updatedAt: "asc" },
    include: {
      client: { select: { name: true } },
      service: { select: { name: true } },
      responsible: { select: { name: true } },
      financeHandovers: { orderBy: { round: "desc" }, take: 1, include: { submittedBy: { select: { name: true } }, reviewedBy: { select: { name: true } } } },
      ...jobFinanceSelect,
    },
  });
  // "To invoice" means accepted with something still to bill.
  const rows = jobs
    .map((j) => ({ j, f: financialsOf(j), h: j.financeHandovers[0] }))
    .filter((r) => tab !== "invoice" || r.f.invoiced <= 0.005 || r.f.unbilledBillableCosts + r.f.unbilledMarkup > 0.005 || r.f.draftLines > 0 || (!!r.h && readServiceCharges(r.h.serviceCharges).length > 0 && !r.h.serviceChargesInvoiceId));

  const th = "px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500";
  return (
    <div>
      <PageHeader title="Jobs from Operations" description="Check what Operations sent, accept it or return it, then invoice the customer." />
      <nav className="mb-4 flex overflow-x-auto border-b border-zinc-200 dark:border-zinc-800" aria-label="Handover lists">
        {TABS.map((t, i) => (
          <Link
            key={t.key}
            href={`/finance/handover?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium ${
              t.key === tab ? "border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300" : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}
          >
            {t.label}
            {counts[i] > 0 && (
              <span className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${i < 3 ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>
                {counts[i]}
              </span>
            )}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <EmptyState message={tab === "waiting" ? "Nothing waiting. Jobs appear here when Operations sends them to Finance." : "No jobs in this list."} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60">
              <tr>
                <th className={th}>Job</th>
                <th className={th}>Customer</th>
                <th className={th}>Sent by</th>
                <th className={`${th} text-right`}>To bill</th>
                <th className={`${th} text-right`}>Costs</th>
                <th className={th}>Status</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map(({ j, h }) => (
                <tr key={j.id} className="align-top hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                  <td className="px-4 py-3">
                    <Link href={`/jobs/${j.id}#handover`} className="whitespace-nowrap font-semibold text-brand-700 hover:underline dark:text-brand-300">
                      {j.jobNumber}
                    </Link>
                    <p className="text-xs text-zinc-500">{j.service.name}</p>
                  </td>
                  <td className="px-4 py-3 text-zinc-800 dark:text-zinc-200">{j.client.name}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {h?.submittedBy?.name ?? j.responsible?.name ?? "—"}
                    {h && <p className="text-xs text-zinc-500">{formatDate(h.submittedAt)} · round {h.round}</p>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{h ? formatCurrency(Number(h.billingTotal)) : "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-600 dark:text-zinc-400">{h ? formatCurrency(Number(h.costTotal)) : "—"}</td>
                  <td className="px-4 py-3">
                    <span className="whitespace-nowrap text-xs font-medium text-zinc-700 dark:text-zinc-300">{FINANCE_STATUS_LABEL[j.financeStatus as FinanceStatus]}</span>
                    {h?.reviewedBy && <p className="text-xs text-zinc-500">{h.reviewedBy.name}</p>}
                    {tab === "changes" && h?.note && <p className="mt-0.5 max-w-[240px] text-xs text-orange-700 dark:text-orange-400">“{h.note}”</p>}
                    {tab === "returned" && h?.returnReason && <p className="mt-0.5 max-w-[240px] text-xs text-red-700 dark:text-red-400">“{h.returnReason}”</p>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/jobs/${j.id}#${tab === "invoice" ? "billing" : "handover"}`} className="whitespace-nowrap rounded-md border border-zinc-300 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
                      {tab === "invoice" ? "Invoice" : tab === "returned" ? "View" : "Open"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
