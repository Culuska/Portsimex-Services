import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";

/** Every Finance queue in one place, each linking to where the work is done. */
export async function FinanceQueues({ staffAdvances }: { staffAdvances: number }) {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const [toPay, toSettle, toSign, toIssue, notCleared, fromOps, invoiceApprovals, overdue, unmatched] = await Promise.all([
    prisma.expenseRequest.count({ where: { status: "APPROVED" } }),
    prisma.expenseRequest.count({ where: { status: "VERIFIED" } }),
    prisma.cheque.count({ where: { status: "PREPARED" } }),
    prisma.cheque.count({ where: { status: "SIGNED" } }),
    prisma.cheque.count({ where: { status: "ISSUED" } }),
    prisma.job.count({ where: { financeStatus: { in: ["PENDING_REVIEW", "AMENDMENT_REQUESTED"] } } }),
    prisma.invoice.count({ where: { status: "DRAFT", approvalRequestedAt: { not: null }, approvedAt: null } }),
    prisma.invoice.count({ where: { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] }, dueDate: { lt: today } } }),
    prisma.bankStatementLine.count({ where: { ledgerLineId: null } }),
  ]);
  const queues: { label: string; n: number; href: string; hint?: string; urgent?: boolean }[] = [
    { label: "Money requests to pay", n: toPay, href: "/expense-requests?tab=pay", urgent: true },
    { label: "Jobs from Operations to check", n: fromOps, href: "/finance/handover", urgent: true },
    { label: "Invoices waiting for approval", n: invoiceApprovals, href: "/invoices", urgent: true },
    { label: "Cheques to sign", n: toSign, href: "/finance/cheques" },
    { label: "Cheques to issue", n: toIssue, href: "/finance/cheques" },
    { label: "Staff advances to settle", n: toSettle, href: "/expense-requests?tab=settle", hint: `${formatCurrency(staffAdvances)} with officers` },
    { label: "Overdue invoices", n: overdue, href: "/invoices", urgent: true },
    { label: "Issued cheques not cleared", n: notCleared, href: "/finance/cheques" },
    { label: "Bank lines to match", n: unmatched, href: "/finance/reconcile" },
  ];
  const waiting = queues.filter((q) => q.n > 0).length;
  return (
    <section className="mb-6 rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950" aria-label="Finance queues">
      <div className="flex items-baseline justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Waiting for Finance</h2>
        <span className="text-sm text-zinc-500">{waiting === 0 ? "Nothing waiting" : `${waiting} queue${waiting === 1 ? "" : "s"} with work`}</span>
      </div>
      <ul className="grid grid-cols-1 divide-y divide-zinc-100 sm:grid-cols-3 sm:divide-y-0 dark:divide-zinc-800">
        {queues.map((q) => (
          <li key={q.label}>
            <Link href={q.href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900">
              <span className="text-sm text-zinc-700 dark:text-zinc-300">
                {q.label}
                {q.hint && <span className="block text-xs text-zinc-500">{q.hint}</span>}
              </span>
              <span
                className={`min-w-8 rounded-full px-2 py-0.5 text-center text-sm font-semibold ${
                  q.n === 0 ? "bg-zinc-100 text-zinc-400 dark:bg-zinc-900" : q.urgent ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                }`}
              >
                {q.n}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
