import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Badge, Fold } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import { advanceBalance, isOpen, REQUEST_STATUS_LABELS, type RequestStatus } from "@/lib/expense-request-rules";

/** Money asked for on this job (expense requests / staff advances). */
export async function MoneyRequestsCard({ jobId, canRequest }: { jobId: string; canRequest: boolean }) {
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
  const status =
    requests.length === 0 ? "None" : `${open.length} open of ${requests.length}${withOfficers > 0 ? ` · ${formatCurrency(withOfficers)} with officers` : ""}`;
  return (
    <Fold id="money" title="Money for this job" status={status} tone={open.length ? "warn" : "muted"}>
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
