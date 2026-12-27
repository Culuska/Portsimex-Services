import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { expenseRequestScopeWhere, requirePermission } from "@/lib/session";
import { canApproveAmount, hasPermission } from "@/lib/permission-catalog";
import { activeMoneyAccounts } from "@/lib/finance";
import { formatCurrency, formatDate } from "@/lib/format";
import { Badge, Card, PageHeader } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { REQUEST_STATUS_LABELS, settlementOf, type RequestStatus } from "@/lib/expense-request-rules";
import RequestLines from "../RequestLines";
import { budgetUse } from "@/lib/budget";
import { committedOf, overBudgetBy, percentUsed } from "@/lib/budget-rules";
import {
  cancelExpenseRequestAction,
  closeExpenseRequestAction,
  confirmReceiptAction,
  decideExpenseRequestAction,
  payExpenseRequestAction,
  resubmitExpenseRequestAction,
  submitSpentAction,
  verifySpentAction,
} from "../actions";

const BILLING_LABEL: Record<string, string> = { BILLABLE: "Re-charged at cost", BILLABLE_WITH_MARKUP: "Re-charged + markup", NON_BILLABLE: "Company cost" };
const PAY_METHODS = [
  ["CASH", "Cash"],
  ["MOBILE_MONEY", "Mobile money (EVC Plus)"],
  ["BANK_TRANSFER", "Bank transfer"],
  ["CHECK", "Cheque"],
  ["OTHER", "Other"],
] as const;
const btnGreen = "rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60";

export default async function ExpenseRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission("expenses.create", "expenses.approve", "expenses.pay");
  const { id } = await params;
  const r = await prisma.expenseRequest.findFirst({
    where: { AND: [{ id }, expenseRequestScopeWhere(me)] },
    include: {
      job: { select: { id: true, jobNumber: true, title: true, client: { select: { name: true } } } },
      lines: { orderBy: { position: "asc" }, include: { category: true, expense: { select: { id: true, expenseNumber: true } } } },
      requestedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      paidBy: { select: { name: true } },
      paidFrom: { select: { name: true } },
      receivedBy: { select: { name: true } },
      verifiedBy: { select: { name: true } },
      closedBy: { select: { name: true } },
      overBudgetApprovedBy: { select: { name: true } },
      cheque: { select: { chequeNumber: true, status: true } },
    },
  });
  if (!r) notFound();

  const status = r.status as RequestStatus;
  const mine = r.requestedById === me.id;
  const amount = Number(r.amount);
  const spent = r.lines.reduce((s, l) => s + Number(l.actualAmount ?? 0), 0);
  const recorded = r.lines.some((l) => l.actualAmount !== null);
  const diff = settlementOf(amount, spent);
  const approver = hasPermission(me.grant, "expenses.approve") && !mine;
  const payer = hasPermission(me.grant, "expenses.pay");
  const needsMoney = (status === "APPROVED" && payer && !mine) || (status === "VERIFIED" && payer);
  const accounts = needsMoney ? await activeMoneyAccounts() : [];
  // The job budget, and what the step in front of this person would do to it.
  const use = await budgetUse(r.job.id);
  const committed = committedOf(use);
  const canAuthorize = hasPermission(me.grant, "payments.authorize");
  const extraNow = status === "SUBMITTED" ? amount : status === "SPENT_SUBMITTED" && diff < 0 ? -diff : 0;
  const overNow = status === "APPROVED" && r.overBudgetApprovedById ? 0 : overBudgetBy(use.budget, committed, extraNow);
  const categories = mine && status === "RETURNED" ? (await prisma.expenseCategory.findMany({ orderBy: { name: "asc" }, select: { name: true } })).map((c) => c.name) : [];

  const timeline: [string, string | null | undefined, Date | null][] = [
    ["Requested", r.requestedBy.name, r.submittedAt],
    ["Approved", r.approvedBy?.name, r.approvedAt],
    ["Paid out", r.paidBy?.name, r.paidAt],
    ["Money received", r.receivedBy?.name, r.receivedAt],
    ["Receipts sent", r.spentSubmittedAt ? r.requestedBy.name : null, r.spentSubmittedAt],
    ["Receipts verified", r.verifiedBy?.name, r.verifiedAt],
    ["Closed", r.closedBy?.name, r.closedAt],
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={r.requestNumber}
        description={`${r.purpose} · requested by ${r.requestedBy.name}`}
        action={
          <Link href={`/jobs/${r.job.id}`} className="text-sm text-brand-700 hover:underline dark:text-brand-300">
            {r.job.jobNumber} · {r.job.client.name} →
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Lines</h2>
              <span className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                <Badge status={r.status} /> {REQUEST_STATUS_LABELS[status]}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">For</th>
                    <th className="py-1.5 pr-3 font-medium">Category</th>
                    <th className="py-1.5 pr-3 font-medium">Billing</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Requested</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Spent</th>
                    <th className="py-1.5 font-medium">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {r.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3">
                        {l.description}
                        {l.expense && (
                          <Link href={`/expenses/${l.expense.id}`} className="ml-1 text-xs text-brand-700 hover:underline dark:text-brand-300">
                            ({l.expense.expenseNumber ?? "cost"})
                          </Link>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400">{l.category.name}</td>
                      <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400">
                        {BILLING_LABEL[l.billingType]}
                        {Number(l.markupAmount) > 0 ? ` (+${Number(l.markupAmount).toFixed(2)})` : ""}
                      </td>
                      <td className="py-2 pr-3 text-right">{Number(l.amount).toFixed(2)}</td>
                      <td className="py-2 pr-3 text-right">{l.actualAmount === null ? "—" : Number(l.actualAmount).toFixed(2)}</td>
                      <td className="py-2">
                        {l.receiptUrl ? (
                          <a href={`/files/expense-request-line/${l.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline dark:text-brand-300">
                            Open
                          </a>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                  <tr>
                    <td className="py-2 pr-3" colSpan={3}>
                      Total
                    </td>
                    <td className="py-2 pr-3 text-right">{amount.toFixed(2)}</td>
                    <td className="py-2 pr-3 text-right">{recorded ? spent.toFixed(2) : "—"}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            {recorded && diff !== 0 && status !== "CLOSED" && (
              <p className={`mt-3 text-sm ${diff > 0 ? "text-amber-700 dark:text-amber-400" : "text-red-700 dark:text-red-400"}`}>
                {diff > 0 ? `${diff.toFixed(2)} not spent -- the officer returns it to Finance.` : `${(-diff).toFixed(2)} overspent -- Finance reimburses the officer.`}
              </p>
            )}
            {r.note && <p className="mt-3 rounded-md bg-zinc-50 p-3 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">Note: {r.note}</p>}
          </Card>

          <NextStep />
        </div>

        <Card>
          <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Steps</h2>
          <ol className="flex flex-col gap-2.5 text-sm">
            {timeline.map(([label, who, when]) => (
              <li key={label} className="flex gap-2">
                <span className={when ? "text-emerald-600" : "text-zinc-300 dark:text-zinc-700"}>{when ? "✓" : "○"}</span>
                <span>
                  <span className={when ? "font-medium text-zinc-900 dark:text-zinc-100" : "text-zinc-500"}>{label}</span>
                  {when && (
                    <span className="block text-xs text-zinc-500">
                      {who ?? "—"} · {formatDate(when)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
          {r.paidAt && (
            <p className="mt-4 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800">
              Paid from {r.paidFrom?.name ?? "—"} by {r.paymentMethod?.toLowerCase().replace(/_/g, " ") ?? "—"}
              {r.paymentReference ? `, ref ${r.paymentReference}` : ""}.{r.verifiedAt ? "" : " Until the receipts are verified this is a staff advance, not a cost."}
            </p>
          )}
          {r.overBudgetApprovedAt && (
            <p className="mt-2 rounded-md bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950/40 dark:text-red-300">
              Over-budget exception approved by {r.overBudgetApprovedBy?.name ?? "—"} on {formatDate(r.overBudgetApprovedAt)}: {r.overBudgetReason}
            </p>
          )}
          {status === "CLOSED" && r.settlementAmount !== null && Number(r.settlementAmount) !== 0 && (
            <p className="mt-2 text-xs text-zinc-500">
              Settled: {Number(r.settlementAmount) > 0 ? `${Number(r.settlementAmount).toFixed(2)} returned` : `${(-Number(r.settlementAmount)).toFixed(2)} reimbursed`}.
            </p>
          )}
        </Card>
      </div>
    </div>
  );

  // The job budget before / after this step, and the exception reason when it goes over.
  function BudgetNote() {
    if (use.budget === null) return <p className="text-xs text-zinc-500">This job has no budget set.</p>;
    const after = committed + extraNow;
    return (
      <div className={`rounded-md p-3 text-sm ${overNow > 0 ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300" : "bg-zinc-50 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"}`}>
        <p>
          Job budget {formatCurrency(use.budget)}: {formatCurrency(committed)} used{extraNow > 0 ? `, ${formatCurrency(after)} after this (${percentUsed(use.budget, after)}%)` : ` (${percentUsed(use.budget, committed)}%)`}.
        </p>
        {overNow > 0 &&
          (canAuthorize ? (
            <label className="mt-2 flex flex-col gap-1">
              <span className="font-medium">This goes {formatCurrency(overNow)} over the budget. Reason for the exception:</span>
              <input name="overBudgetReason" maxLength={500} className={fieldClass} placeholder="e.g. Extra storage days charged by the port" />
            </label>
          ) : (
            <p className="mt-1 font-medium">
              This goes {formatCurrency(overNow)} over the budget. Someone who can authorize payments has to approve the exception, or a manager raises the job budget.
            </p>
          ))}
      </div>
    );
  }

  // The one step that is this person's to take now.
  function NextStep() {
    if (mine && status === "RETURNED") {
      return (
        <Card>
          <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">Correct and send again</h2>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">The manager returned this request: {r!.note}</p>
          <ActionForm action={resubmitExpenseRequestAction.bind(null, r!.id)} submitLabel="Send again" keepValues>
            <input name="purpose" defaultValue={r!.purpose} required minLength={3} maxLength={300} className={fieldClass} aria-label="What is it for?" />
            <RequestLines
              categories={categories}
              initial={r!.lines.map((l) => ({ description: l.description, amount: String(Number(l.amount)), category: l.category.name, billing: l.billingType, markup: Number(l.markupAmount) ? String(Number(l.markupAmount)) : "" }))}
            />
            <textarea name="note" rows={2} maxLength={1000} placeholder="Note for the manager (optional)" className={fieldClass} />
          </ActionForm>
          <div className="mt-3">
            <ActionForm action={cancelExpenseRequestAction.bind(null, r!.id)} submitLabel="Cancel this request" confirmMessage="Cancel this request?" buttonClassName="text-sm text-red-700 hover:underline" />
          </div>
        </Card>
      );
    }
    if (status === "SUBMITTED") {
      if (approver) {
        const within = canApproveAmount(me.grant, amount);
        return (
          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Your decision</h2>
            <ActionForm action={decideExpenseRequestAction.bind(null, r!.id)} submitLabel="Save decision">
              <div className="flex flex-col gap-2 text-sm" role="radiogroup" aria-label="Decision">
                <label className="flex items-center gap-2">
                  <input type="radio" name="decision" value="approve" required disabled={!within} /> Approve {formatCurrency(amount)}
                  {!within && <span className="text-xs text-zinc-500">(above your approval limit)</span>}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="decision" value="return" /> Return to the officer to correct
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="decision" value="reject" /> Reject
                </label>
              </div>
              <textarea name="note" rows={2} maxLength={1000} placeholder="Note (required to return or reject)" className={fieldClass} />
              <BudgetNote />
            </ActionForm>
          </Card>
        );
      }
      return (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{mine ? "Waiting for the Operations Manager to approve it. You can't approve your own request." : "Waiting for a manager's approval."}</p>
          {mine && (
            <div className="mt-3">
              <ActionForm action={cancelExpenseRequestAction.bind(null, r!.id)} submitLabel="Cancel this request" confirmMessage="Cancel this request?" buttonClassName="text-sm text-red-700 hover:underline" />
            </div>
          )}
        </Card>
      );
    }
    if (status === "APPROVED") {
      if (payer && !mine) {
        return (
          <Card>
            <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">Pay {formatCurrency(amount)} to {r!.requestedBy.name}</h2>
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              Recorded as a staff advance until the receipts are verified.{" "}
              {r!.cheque && r!.cheque.status !== "CANCELLED" ? (
                <Link href="/finance/cheques" className="text-brand-700 hover:underline dark:text-brand-300">
                  Cheque {r!.cheque.chequeNumber} is {r!.cheque.status.toLowerCase()} -- issuing it pays this request.
                </Link>
              ) : (
                <Link href={`/finance/cheques?request=${r!.id}`} className="text-brand-700 hover:underline dark:text-brand-300">
                  Pay by cheque instead →
                </Link>
              )}
            </p>
            <ActionForm action={payExpenseRequestAction.bind(null, r!.id)} submitLabel="Record payment" buttonClassName={btnGreen}>
              <select name="paidFromId" required defaultValue={accounts[0]?.id ?? ""} className={fieldClass} aria-label="Paid from">
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select name="paymentMethod" required defaultValue="CASH" className={fieldClass} aria-label="How it was paid">
                {PAY_METHODS.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              <input name="paymentReference" maxLength={100} placeholder="Reference / cheque or transaction number (optional)" className={fieldClass} />
              <BudgetNote />
            </ActionForm>
          </Card>
        );
      }
      return (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{mine && payer ? "Approved. Someone else in Finance has to pay your own request." : "Approved -- waiting for Finance to pay it."}</p>
        </Card>
      );
    }
    if (status === "PAID") {
      return mine ? (
        <Card>
          <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">Did you receive {formatCurrency(amount)}?</h2>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Confirm only once the money is in your hands.</p>
          <ActionForm action={confirmReceiptAction.bind(null, r!.id)} submitLabel="I received the money" buttonClassName={btnGreen} />
        </Card>
      ) : (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Paid -- waiting for {r!.requestedBy.name} to confirm receiving it.</p>
        </Card>
      );
    }
    if (status === "RECEIVED") {
      return mine ? (
        <Card>
          <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">What did you actually spend?</h2>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Enter the amount for each line (0 if not used) and attach each receipt (PDF, JPG or PNG, up to 4 MB).</p>
          <ActionForm action={submitSpentAction.bind(null, r!.id)} submitLabel="Send receipts for verification" keepValues>
            {r!.lines.map((l, i) => (
              <div key={l.id} className="grid grid-cols-1 gap-2 rounded-md bg-zinc-50 p-3 sm:grid-cols-[1fr_8rem_1fr] sm:items-center dark:bg-zinc-900/60">
                <span className="text-sm">
                  {i + 1}. {l.description} <span className="text-zinc-500">(requested {Number(l.amount).toFixed(2)})</span>
                </span>
                <input name={`actual_${l.id}`} type="number" min="0" step="0.01" required defaultValue={l.actualAmount === null ? "" : String(Number(l.actualAmount))} placeholder="Spent" className={fieldClass} aria-label={`Line ${i + 1} spent`} />
                <span className="flex flex-col gap-0.5">
                  <input name={`receipt_${l.id}`} type="file" accept=".pdf,.jpg,.jpeg,.png" className="text-sm" aria-label={`Line ${i + 1} receipt`} />
                  {l.receiptUrl && <span className="text-xs text-zinc-500">Current: {l.receiptName ?? "receipt"}</span>}
                </span>
              </div>
            ))}
            <textarea name="note" rows={2} maxLength={1000} placeholder="Note for the manager (optional)" className={fieldClass} />
          </ActionForm>
        </Card>
      ) : (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{r!.requestedBy.name} has the money and will send the receipts.</p>
        </Card>
      );
    }
    if (status === "SPENT_SUBMITTED") {
      if (approver) {
        return (
          <Card>
            <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">Check the receipts</h2>
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
              Verifying records {spent.toFixed(2)} as costs on {r!.job.jobNumber}, paid from the advance.
              {diff > 0 ? ` ${diff.toFixed(2)} is then to be returned by the officer.` : diff < 0 ? ` ${(-diff).toFixed(2)} is then owed to the officer.` : ""}
            </p>
            <ActionForm action={verifySpentAction.bind(null, r!.id)} submitLabel="Save">
              <div className="flex flex-col gap-2 text-sm" role="radiogroup" aria-label="Decision">
                <label className="flex items-center gap-2">
                  <input type="radio" name="decision" value="verify" required /> Receipts are correct
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="decision" value="sendBack" /> Send back to the officer to correct
                </label>
              </div>
              <textarea name="note" rows={2} maxLength={1000} placeholder="Note (required to send back)" className={fieldClass} />
              {diff < 0 && <BudgetNote />}
            </ActionForm>
          </Card>
        );
      }
      return (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{mine ? "Waiting for a manager to verify your receipts." : "Waiting for a manager to verify the receipts."}</p>
        </Card>
      );
    }
    if (status === "VERIFIED") {
      if (payer && !(mine && diff < 0)) {
        return (
          <Card>
            <h2 className="mb-1 font-semibold text-zinc-900 dark:text-zinc-50">
              {diff > 0 ? `Collect ${formatCurrency(diff)} back from ${r!.requestedBy.name}` : `Reimburse ${formatCurrency(-diff)} to ${r!.requestedBy.name}`}
            </h2>
            <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">This closes the advance.</p>
            <ActionForm action={closeExpenseRequestAction.bind(null, r!.id)} submitLabel={diff > 0 ? "Money returned -- close" : "Reimbursed -- close"} buttonClassName={btnGreen}>
              <select name="moneyAccountId" required defaultValue={accounts[0]?.id ?? ""} className={fieldClass} aria-label={diff > 0 ? "Returned to" : "Paid from"}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </ActionForm>
          </Card>
        );
      }
      return (
        <Card>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Receipts verified. {diff > 0 ? `${diff.toFixed(2)} to return to Finance.` : `${(-diff).toFixed(2)} for Finance to reimburse.`}
          </p>
        </Card>
      );
    }
    return null;
  }
}
