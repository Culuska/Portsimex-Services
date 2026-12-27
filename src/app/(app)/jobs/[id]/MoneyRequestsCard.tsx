import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Badge, Fold } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import { advanceBalance, isOpen, REQUEST_STATUS_LABELS, type RequestStatus } from "@/lib/expense-request-rules";
import { budgetUse } from "@/lib/budget";
import { budgetTone, committedOf, percentUsed, remainingOf } from "@/lib/budget-rules";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatDate } from "@/lib/format";
import { setJobBudgetAction } from "../budget-actions";

const BAR = { none: "bg-zinc-300", ok: "bg-emerald-500", watch: "bg-amber-400", warn: "bg-orange-500", over: "bg-red-600" };

/** Money asked for on this job (expense requests / staff advances). */
export async function MoneyRequestsCard({ jobId, canRequest, canSetBudget }: { jobId: string; canRequest: boolean; canSetBudget: boolean }) {
  const [use, job] = await Promise.all([
    budgetUse(jobId),
    prisma.job.findUniqueOrThrow({ where: { id: jobId }, select: { budgetSetAt: true, budgetSetBy: { select: { name: true } } } }),
  ]);
  const committed = committedOf(use);
  const pct = percentUsed(use.budget, committed);
  const tone = budgetTone(use.budget, committed);
  const remaining = remainingOf(use);
  const requests = await prisma.expenseRequest.findMany({
    where: { jobId },
    orderBy: { createdAt: "desc" },
    include: { requestedBy: { select: { name: true } }, lines: { select: { actualAmount: true } } },
  });
  const open = requests.filter((r) => isOpen(r.status as RequestStatus));
  const withOfficers = requests.reduce(
    (s, r) => s + advanceBalance({ status: r.status as RequestStatus, amount: Number(r.amount), spent: r.lines.some((l) => l.actualAmount !== null) ? r.lines.reduce((t, l) => t + Number(l.actualAmount ?? 0), 0) : null }),
    0,
  );
  const budgetText = use.budget === null ? "No budget" : tone === "over" ? `Over budget by ${formatCurrency(-(remaining ?? 0))}` : `Budget ${pct}% used`;
  const status = `${budgetText} · ${requests.length === 0 ? "no requests" : `${open.length} open request${open.length === 1 ? "" : "s"}`}${withOfficers > 0 ? ` · ${formatCurrency(withOfficers)} with officers` : ""}`;
  return (
    <Fold id="money" title="Budget and money" status={status} tone={tone === "over" ? "bad" : tone === "warn" || tone === "watch" || open.length ? "warn" : "muted"}>
      <div className="mb-4 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
        {use.budget === null ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No budget set. Costs so far: {formatCurrency(committed)}.</p>
        ) : (
          <>
            <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span>
                <span className="font-semibold">{formatCurrency(committed)}</span> of {formatCurrency(use.budget)} used ({pct}%)
              </span>
              <span className={tone === "over" ? "font-medium text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}>
                {tone === "over" ? `${formatCurrency(-(remaining ?? 0))} over budget` : `${formatCurrency(remaining ?? 0)} left`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" role="progressbar" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
              <div className={`h-full ${BAR[tone]}`} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
            </div>
          </>
        )}
        <p className="mt-2 text-xs text-zinc-500">
          Costs {formatCurrency(use.costs)} · approved or paid out, receipts pending {formatCurrency(use.advances)}
          {use.requested > 0 ? ` · waiting for approval ${formatCurrency(use.requested)} (not counted yet)` : ""}
          {use.budget !== null && job.budgetSetAt ? ` · budget set by ${job.budgetSetBy?.name ?? "—"} on ${formatDate(job.budgetSetAt)}` : ""}
        </p>
        {canSetBudget && (
          <details className="mt-2">
            <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">{use.budget === null ? "Set a budget" : "Change the budget"}</summary>
            <ActionForm action={setJobBudgetAction.bind(null, jobId)} submitLabel="Save budget" className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-start">
              <input name="budgetAmount" type="number" min="0" step="0.01" defaultValue={use.budget ?? ""} placeholder="Budget (empty = none)" aria-label="Budget" className={`${fieldClass} sm:w-44`} />
              <input name="reason" maxLength={500} placeholder={use.budget === null ? "Note (optional)" : "Why it changes (required)"} aria-label="Reason" className={`${fieldClass} sm:flex-1`} />
            </ActionForm>
          </details>
        )}
      </div>
      {requests.length > 0 && (
        <ul className="mb-3 divide-y divide-zinc-100 dark:divide-zinc-800">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <Link href={`/expense-requests/${r.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {r.requestNumber}
                </Link>{" "}
                · {r.purpose} <span className="text-zinc-500">· {r.requestedBy.name}</span>
              </span>
              <span className="flex items-center gap-2" title={REQUEST_STATUS_LABELS[r.status as RequestStatus]}>
                <span className="font-medium">{formatCurrency(r.amount.toString())}</span>
                <Badge status={r.status} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {requests.length === 0 && <p className="mb-3 text-sm text-zinc-500">No money has been requested for this job.</p>}
      {canRequest && (
        <Link href={`/expense-requests/new?job=${jobId}`} className="inline-block rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
          Request money
        </Link>
      )}
      <p className="mt-2 text-xs text-zinc-500">Money given to an officer is a staff advance until the receipts are verified; then each line becomes a cost on the job.</p>
    </Fold>
  );
}
