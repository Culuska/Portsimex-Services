import CashBankTabs from "../CashBankTabs";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/session";
import { Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import { fieldClass } from "@/components/field-class";
import { formatCurrency, formatDate } from "@/lib/format";
import { suggestMatch } from "@/lib/finance-tools-rules";
import { unmatchedBook } from "@/lib/reconcile";
import { addStatementLinesAction, autoMatchAction, deleteStatementLineAction, matchStatementLineAction, unmatchStatementLineAction } from "../reconcile-actions";

const small = "text-xs font-medium text-brand-700 hover:underline dark:text-brand-300";
const money = (n: number) => `${n < 0 ? "−" : ""}${formatCurrency(Math.abs(n))}`;

export default async function ReconcilePage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const me = await requirePermission("finance.banking");
  const accounts = await prisma.moneyAccount.findMany({ where: { active: true, kind: { in: ["BANK", "MOBILE_MONEY"] } }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
  const { account: accountParam } = await searchParams;
  const account = accounts.find((a) => a.id === accountParam) ?? accounts[0];
  if (!account) {
    return (
      <div>
        <CashBankTabs grant={me.grant} current="reconcile" />
        <PageHeader title="Bank reconciliation" />
        <EmptyState message="Add a bank or mobile money account under Cash & bank first." />
      </div>
    );
  }
  const [lines, book, balance] = await Promise.all([
    prisma.bankStatementLine.findMany({
      where: { moneyAccountId: account.id },
      orderBy: { date: "desc" },
      take: 500,
      include: { ledgerLine: { include: { transaction: { select: { memo: true, transactionDate: true } } } }, matchedBy: { select: { name: true } } },
    }),
    unmatchedBook(prisma, account.accountId),
    prisma.ledgerLine.groupBy({ by: ["direction"], where: { accountId: account.accountId }, _sum: { amount: true } }),
  ]);
  const sum = (d: string) => Number(balance.find((b) => b.direction === d)?._sum.amount ?? 0);
  const bookBalance = sum("DEBIT") - sum("CREDIT");
  const open = lines.filter((l) => !l.ledgerLineId);
  const matched = lines.filter((l) => l.ledgerLineId);
  const statementTotal = lines.reduce((s, l) => s + Number(l.amount), 0);

  return (
    <div>
      <CashBankTabs grant={me.grant} current="reconcile" />
      <PageHeader title="Bank reconciliation" description="Paste the bank's statement lines, then match each one to the movement recorded in the books." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Accounts">
        {accounts.map((a) => (
          <Link
            key={a.id}
            href={`/finance/reconcile?account=${a.id}`}
            className={`rounded-full border px-3 py-1 text-sm ${a.id === account.id ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
          >
            {a.name}
          </Link>
        ))}
      </nav>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Balance in the books" value={money(bookBalance)} />
        <StatCard label="Statement lines entered" value={money(statementTotal)} hint={`${lines.length} line${lines.length === 1 ? "" : "s"}`} />
        <StatCard label="Statement lines to match" value={String(open.length)} />
        <StatCard label="Book movements not on a statement" value={String(book.length)} hint="e.g. cheques not yet cleared" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">To match ({open.length})</h2>
              {open.length > 0 && <ActionForm action={autoMatchAction.bind(null, account.id)} submitLabel="Match the clear ones automatically" buttonClassName={small} />}
            </div>
            {open.length === 0 ? (
              <p className="text-sm text-zinc-500">Every statement line is matched.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {open.map((l) => {
                  const d = l.date.toISOString().slice(0, 10);
                  const amount = Number(l.amount);
                  const suggestion = suggestMatch({ date: d, amount }, book);
                  const candidates = book.filter((b) => Math.round(b.amount * 100) === Math.round(amount * 100));
                  return (
                    <li key={l.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="text-sm">
                        <span className="font-medium">{money(amount)}</span> · {formatDate(l.date)} · {l.description}
                        {l.reference && <span className="text-zinc-500"> · ref {l.reference}</span>}
                      </div>
                      <div className="flex flex-col gap-1 sm:w-80">
                        {candidates.length === 0 ? (
                          <span className="text-xs text-amber-700 dark:text-amber-400">Nothing in the books for this amount -- record it (e.g. bank charges) first.</span>
                        ) : (
                          <ActionForm action={matchStatementLineAction.bind(null, l.id)} submitLabel="Match" buttonClassName={small} className="flex flex-col gap-1">
                            <select name="ledgerLineId" defaultValue={suggestion?.id ?? ""} required className={fieldClass} aria-label="Movement in the books">
                              <option value="" disabled>
                                Choose the movement…
                              </option>
                              {candidates.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.date} · {b.memo.slice(0, 60)}
                                </option>
                              ))}
                            </select>
                          </ActionForm>
                        )}
                        <ActionForm action={deleteStatementLineAction.bind(null, l.id)} submitLabel="Remove line" confirmMessage="Remove this statement line (entered by mistake)?" buttonClassName="text-xs text-zinc-500 hover:text-red-700 hover:underline" />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Matched ({matched.length})</h2>
            {matched.length === 0 ? (
              <p className="text-sm text-zinc-500">Nothing matched yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="text-xs text-zinc-500">
                    <tr>
                      <th className="py-1 pr-3 font-medium">Statement</th>
                      <th className="py-1 pr-3 text-right font-medium">Amount</th>
                      <th className="py-1 pr-3 font-medium">In the books</th>
                      <th className="py-1 font-medium" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {matched.slice(0, 100).map((l) => (
                      <tr key={l.id}>
                        <td className="py-1.5 pr-3">
                          {formatDate(l.date)} · {l.description}
                        </td>
                        <td className="py-1.5 pr-3 text-right whitespace-nowrap">{money(Number(l.amount))}</td>
                        <td className="py-1.5 pr-3 text-zinc-600 dark:text-zinc-400">
                          {l.ledgerLine?.transaction.memo}
                          <span className="block text-xs text-zinc-500">by {l.matchedBy?.name ?? "—"}</span>
                        </td>
                        <td className="py-1.5">
                          <ActionForm action={unmatchStatementLineAction.bind(null, l.id)} submitLabel="Unmatch" buttonClassName="text-xs text-zinc-500 hover:underline" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">Add statement lines</h2>
            <p className="mb-2 text-xs text-zinc-500">
              Paste from the bank&apos;s file, one line each: <code>date, description, amount, reference</code>. Money out is negative (or in brackets). Lines already entered are skipped.
            </p>
            <ActionForm action={addStatementLinesAction.bind(null, account.id)} submitLabel="Add lines">
              <textarea name="lines" required rows={6} placeholder={"2027-01-05, Cheque 000123, -150.00, 000123\n06/01/2027, Transfer from Acuity, 1200.50, TT88"} className={`${fieldClass} font-mono text-xs`} aria-label="Statement lines" />
            </ActionForm>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">In the books, not on a statement</h2>
            {book.length === 0 ? (
              <p className="text-sm text-zinc-500">None.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {book.slice(0, 30).map((b) => (
                  <li key={b.id} className="flex justify-between gap-2">
                    <span className="truncate text-zinc-600 dark:text-zinc-400" title={b.memo}>
                      {b.date} · {b.memo}
                    </span>
                    <span className="shrink-0">{money(b.amount)}</span>
                  </li>
                ))}
                {book.length > 30 && <li className="text-xs text-zinc-500">+ {book.length - 30} more</li>}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
