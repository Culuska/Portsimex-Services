import CashBankTabs from "../CashBankTabs";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatCurrency, formatDate } from "@/lib/format";
import type { Prisma } from "@/generated/prisma/client";
import { cancelChequeAction, clearChequeAction, issueChequeAction, prepareChequeAction, signChequeAction } from "../cheque-actions";

const TABS: { key: string; label: string; where: Prisma.ChequeWhereInput }[] = [
  { key: "open", label: "To sign / issue / clear", where: { status: { in: ["PREPARED", "SIGNED", "ISSUED"] } } },
  { key: "cleared", label: "Cleared", where: { status: "CLEARED" } },
  { key: "cancelled", label: "Cancelled", where: { status: "CANCELLED" } },
  { key: "all", label: "All", where: {} },
];
const small = "text-xs font-medium text-brand-700 hover:underline dark:text-brand-300";

export default async function ChequesPage({ searchParams }: { searchParams: Promise<{ tab?: string; request?: string }> }) {
  const me = await requirePermission("expenses.pay", "bills.pay", "payments.authorize", "finance.banking");
  const { tab: tabKey, request: requestParam } = await searchParams;
  const tab = TABS.find((t) => t.key === tabKey) ?? TABS[0];
  const canPrepare = hasPermission(me.grant, "expenses.pay") || hasPermission(me.grant, "bills.pay");
  const canSign = hasPermission(me.grant, "payments.authorize");
  const canClear = hasPermission(me.grant, "finance.banking");
  const [cheques, counts, banks, approved] = await Promise.all([
    prisma.cheque.findMany({
      where: tab.where,
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        moneyAccount: { select: { name: true } },
        expenseRequest: { select: { id: true, requestNumber: true } },
        preparedBy: { select: { name: true } },
        signedBy: { select: { name: true } },
        issuedBy: { select: { name: true } },
      },
    }),
    Promise.all(TABS.map((t) => prisma.cheque.count({ where: t.where }))),
    prisma.moneyAccount.findMany({ where: { active: true, kind: "BANK" }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true } }),
    canPrepare
      ? prisma.expenseRequest.findMany({
          where: { status: "APPROVED", OR: [{ cheque: null }, { cheque: { status: "CANCELLED" } }] },
          orderBy: { approvedAt: "asc" },
          select: { id: true, requestNumber: true, amount: true, requestedBy: { select: { name: true } }, job: { select: { jobNumber: true } } },
        })
      : Promise.resolve([]),
  ]);

  return (
    <div>
      <CashBankTabs grant={me.grant} current="cheques" />
      <PageHeader title="Cheque register" description="Prepared by Finance, signed by someone who can authorize payments, issued, then cleared on the bank statement." />
      {canPrepare && (
        <Card className="mb-6">
          <details open={!!requestParam || cheques.length === 0}>
            <summary className="cursor-pointer font-semibold text-zinc-900 dark:text-zinc-50">+ Prepare a cheque</summary>
            {banks.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500">Add a bank account under Cash &amp; bank first.</p>
            ) : (
              <ActionForm action={prepareChequeAction} submitLabel="Prepare cheque" className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-6">
                <select name="moneyAccountId" required defaultValue={banks[0].id} className={`${fieldClass} sm:col-span-2`} aria-label="Bank account">
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <input name="chequeNumber" required maxLength={30} placeholder="Cheque number" className={fieldClass} aria-label="Cheque number" />
                <input name="chequeDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} className={fieldClass} aria-label="Cheque date" />
                <input name="amount" type="number" min="0.01" step="0.01" placeholder="Amount" className={`${fieldClass} sm:col-span-2`} aria-label="Amount" />
                <select name="expenseRequestId" defaultValue={requestParam ?? ""} className={`${fieldClass} sm:col-span-3`} aria-label="Pays expense request">
                  <option value="">Not for an expense request (supplier, other)</option>
                  {approved.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.requestNumber} · {r.job.jobNumber} · {r.requestedBy.name} · {Number(r.amount).toFixed(2)}
                    </option>
                  ))}
                </select>
                <input name="payee" maxLength={200} placeholder="Pay to (for a request: the officer)" className={`${fieldClass} sm:col-span-3`} aria-label="Payee" />
                <input name="purpose" maxLength={300} placeholder="What it is for (for a request: filled in)" className={`${fieldClass} sm:col-span-6`} aria-label="Purpose" />
                <p className="text-xs text-zinc-500 sm:col-span-6">For an expense request the amount and payee come from the request. Issuing the cheque then pays the request.</p>
              </ActionForm>
            )}
          </details>
        </Card>
      )}

      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Cheque lists">
        {TABS.map((t, i) => (
          <Link
            key={t.key}
            href={`/finance/cheques?tab=${t.key}`}
            className={`rounded-full border px-3 py-1 text-sm ${t.key === tab.key ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
          >
            {t.label} <span className="opacity-75">({counts[i]})</span>
          </Link>
        ))}
      </nav>

      {cheques.length === 0 ? (
        <EmptyState message="No cheques here." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Cheque</th>
                <th className="px-4 py-3 font-medium">Pay to</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">For</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Next</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 align-top dark:divide-zinc-800">
              {cheques.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <span className="font-medium">{c.chequeNumber}</span>
                    <span className="block text-xs text-zinc-500">
                      {c.moneyAccount.name} · {formatDate(c.chequeDate)}
                    </span>
                  </td>
                  <td className="px-4 py-3">{c.payee}</td>
                  <td className="px-4 py-3 text-right font-medium">{formatCurrency(c.amount.toString())}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {c.purpose}
                    {c.expenseRequest && (
                      <Link href={`/expense-requests/${c.expenseRequest.id}`} className="block text-xs text-brand-700 hover:underline dark:text-brand-300">
                        {c.expenseRequest.requestNumber}
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Badge status={c.status} />
                    <span className="mt-1 block text-xs text-zinc-500">
                      Prepared by {c.preparedBy.name}
                      {c.signedBy ? ` · signed by ${c.signedBy.name}` : ""}
                      {c.issuedBy ? ` · issued by ${c.issuedBy.name} ${formatDate(c.issuedAt)}` : ""}
                      {c.clearedAt ? ` · cleared ${formatDate(c.clearedAt)}` : ""}
                      {c.cancelReason ? ` · cancelled: ${c.cancelReason}` : ""}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex min-w-44 flex-col gap-2">
                      {c.status === "PREPARED" &&
                        (canSign && c.preparedById !== me.id ? (
                          <ActionForm action={signChequeAction.bind(null, c.id)} submitLabel="Sign" buttonClassName={small} />
                        ) : (
                          <span className="text-xs text-zinc-500">Waiting for a signature{c.preparedById === me.id ? " (not by you)" : ""}</span>
                        ))}
                      {c.status === "SIGNED" && canPrepare && (
                        <ActionForm action={issueChequeAction.bind(null, c.id)} submitLabel={c.expenseRequest ? "Issue -- pays the request" : "Issue"} buttonClassName={small} confirmMessage={`Issue cheque ${c.chequeNumber} to ${c.payee}?`}>
                          {c.expenseRequest && <input name="overBudgetReason" maxLength={500} placeholder="Over-budget reason (only if asked)" className={fieldClass} aria-label="Over-budget reason" />}
                        </ActionForm>
                      )}
                      {c.status === "ISSUED" && canClear && (
                        <ActionForm action={clearChequeAction.bind(null, c.id)} submitLabel="Mark cleared" buttonClassName={small} className="flex items-center gap-2">
                          <input name="clearedOn" type="date" defaultValue={new Date().toISOString().slice(0, 10)} className={fieldClass} aria-label="Cleared on" />
                        </ActionForm>
                      )}
                      {(c.status === "PREPARED" || c.status === "SIGNED") && canPrepare && (
                        <details>
                          <summary className="cursor-pointer text-xs text-red-700 hover:underline">Cancel…</summary>
                          <ActionForm action={cancelChequeAction.bind(null, c.id)} submitLabel="Cancel cheque" className="mt-1 flex flex-col gap-1">
                            <input name="reason" required minLength={3} maxLength={500} placeholder="Reason (spoiled, wrong amount…)" className={fieldClass} aria-label="Reason" />
                          </ActionForm>
                        </details>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
