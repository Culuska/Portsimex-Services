// Dashboard B -- Finance: invoicing, collections, expenses and cash flow for
// the chosen period.
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { financeData, periodOf, RANGES, TX_TYPES, type TxFilters } from "@/lib/dashboard/finance";
import { formatCurrency, formatDate } from "@/lib/format";
import { AlertList, BarChart, ButtonLink, CHART, DashHeader, Donut, Empty, KpiCard, Panel, Pill, RangeSwitch, SearchBox } from "./kit";

const select = "rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900";

export default async function FinanceDashboard({ me, tabs, range, filters }: { me: CurrentUser; tabs: React.ReactNode; range?: string; filters: TxFilters }) {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(me.grant, p);
  const p = periodOf(range);
  const [d, accounts, clients] = await Promise.all([
    financeData(p, filters),
    prisma.moneyAccount.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 300 }),
  ]);
  const k = d.kpi;
  const c = d.collection;
  const pct = c.issued > 0.005 ? Math.round((c.collected / c.issued) * 100) : null;
  const filtered = Object.values(filters).some(Boolean);

  return (
    <div>
      <DashHeader title="Finance overview" subtitle={`Invoices, collections, expenses and cash flow · ${p.label.toLowerCase()} (${formatDate(p.from)} – ${formatDate(new Date(p.to.getTime() - 1))})`}>
        <RangeSwitch view="finance" current={p.key} options={[...RANGES]} />
        <SearchBox action="/invoices" placeholder="Search invoices or customers" />
      </DashHeader>
      {tabs}

      <div className="mb-5 flex flex-wrap gap-2">
        {can("payments.record") && <ButtonLink href="/invoices?f=unpaid">Record a customer payment</ButtonLink>}
        {can("expenses.pay") && <ButtonLink href="/expense-requests">Pay money requests</ButtonLink>}
        {can("finance.banking") && <ButtonLink href="/finance/reconcile">Bank reconciliation</ButtonLink>}
        {can("reports.financial") && <ButtonLink href="/finance/reports/profit-loss">Financial reports</ButtonLink>}
      </div>

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiCard icon="invoice" label="Total invoiced" value={formatCurrency(k.invoiced.amount)} sub={`${k.invoiced.count} invoice${k.invoiced.count === 1 ? "" : "s"}`} delta={k.invoiced.delta} href="/invoices?f=all" tone="navy" />
        <KpiCard icon="check" label="Payments received" value={formatCurrency(k.received.amount)} sub={`${k.received.count} payment${k.received.count === 1 ? "" : "s"}`} delta={k.received.delta} href={`/finance/payments?range=${p.key}`} tone="green" />
        <KpiCard icon="receivable" label="Outstanding" value={formatCurrency(k.outstanding.amount)} sub={`${k.outstanding.count} unpaid`} href="/invoices?f=unpaid" tone="amber" />
        <KpiCard icon="alert" label="Overdue invoices" value={k.overdue.count} sub={formatCurrency(k.overdue.amount)} href="/invoices?f=overdue" tone="red" />
        <KpiCard icon="expense" label="Total expenses" value={formatCurrency(k.expenses.amount)} delta={k.expenses.delta} href={can("reports.financial") ? "/finance/reports/profit-loss" : "/expenses"} tone="violet" />
        <KpiCard icon="hourglass" label="Pending payments" value={k.pending.count} sub={formatCurrency(k.pending.amount)} href="/expense-requests" tone="amber" />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Panel title="Revenue and expenses" icon="summary" className="xl:col-span-5" right={<span className="text-xs text-zinc-500">last 6 months, from the books</span>}>
          <div className="p-4">
            <BarChart labels={d.monthly.map((m) => m.label)} series={[{ name: "Revenue", color: CHART.navy, values: d.monthly.map((m) => m.revenue) }, { name: "Expenses", color: CHART.red, values: d.monthly.map((m) => m.expenses) }]} />
            <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
              <div>
                <dt className="text-xs text-zinc-500">Income ({p.label.toLowerCase()})</dt>
                <dd className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(d.totals.revenue)}</dd>
                <dd className="text-[11px] text-zinc-500">costs re-charged at cost are not income</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Expenses</dt>
                <dd className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(d.totals.expenses)}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Net result</dt>
                <dd className={`font-semibold tabular-nums ${d.totals.net < 0 ? "text-accent-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>{formatCurrency(d.totals.net)}</dd>
              </div>
            </dl>
          </div>
        </Panel>
        <div className="flex flex-col gap-6 xl:col-span-3">
        <Panel title="Payment collection" icon="cash">
          <div className="p-4">
            {c.issued <= 0.005 ? (
              <Empty>No invoices issued in this period.</Empty>
            ) : (
              <Donut
                centre={pct === null ? "—" : `${pct}%`}
                caption="collected"
                segments={[
                  { label: "Collected", value: c.collected, color: CHART.navy },
                  { label: "Outstanding", value: c.notDue, color: CHART.grey },
                  { label: "Overdue", value: c.late, color: CHART.red },
                ]}
              />
            )}
            <p className="mt-3 text-xs text-zinc-500">Invoices issued {p.label.toLowerCase()}: {formatCurrency(c.issued)}</p>
          </div>
        </Panel>
        <Panel title="Financial alerts" icon="alert" >
          <AlertList
            items={[
              { tone: "red", text: `Overdue customer invoices (${formatCurrency(k.overdue.amount)})`, href: "/invoices?f=overdue", count: k.overdue.count },
              { tone: "red", text: "Supplier bills past their due date", href: "/finance/bills", count: d.billsOverdue },
              { tone: "amber", text: "Expense requests waiting for approval", href: "/expense-requests", count: d.queues.find((q) => q.key === "approve")?.count ?? 0 },
              { tone: "amber", text: "Approved money not yet paid", href: "/expense-requests", count: d.queues.find((q) => q.key === "pay")?.count ?? 0 },
              { tone: "amber", text: "Bank lines not matched (reconciliation)", href: "/finance/reconcile", count: d.queues.find((q) => q.key === "bank")?.count ?? 0 },
              { tone: "violet", text: "Jobs from Operations to check", href: "/finance/handover", count: d.queues.find((q) => q.key === "handover")?.count ?? 0 },
            ]}
          />
        </Panel>
        </div>
        <Panel title="Finance queues" icon="hourglass" className="xl:col-span-4">
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {d.queues.map((q) => (
              <li key={q.key}>
                <Link href={q.href} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                  <span className="min-w-0">
                    <span className="block text-zinc-800 dark:text-zinc-200">{q.label}</span>
                    <span className="block text-xs text-zinc-500">
                      {q.amount !== null && q.count > 0 ? `${formatCurrency(q.amount)} · ` : ""}
                      {q.oldest && q.count > 0 ? `oldest ${formatDate(q.oldest)}` : q.count === 0 ? "nothing waiting" : ""}
                    </span>
                  </span>
                  <span className={`min-w-8 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${q.count ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800"}`}>{q.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Panel title="Recent transactions" icon="bank" className="xl:col-span-12" action={can("reports.financial") ? { href: "/accounting", label: "All entries" } : undefined}>
          <form className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-4 py-3 dark:border-zinc-800" aria-label="Filter transactions">
            <input type="hidden" name="view" value="finance" />
            <input type="hidden" name="range" value={p.key} />
            <select name="type" defaultValue={filters.type ?? ""} className={select} aria-label="Type">
              <option value="">All types</option>
              {Object.entries(TX_TYPES).map(([key, t]) => (
                <option key={key} value={key}>
                  {t.label}
                </option>
              ))}
            </select>
            <select name="client" defaultValue={filters.client ?? ""} className={select} aria-label="Customer">
              <option value="">All customers</option>
              {clients.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <select name="account" defaultValue={filters.account ?? ""} className={select} aria-label="Account">
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select name="method" defaultValue={filters.method ?? ""} className={select} aria-label="Payment method">
              <option value="">Any method</option>
              <option value="CASH">Cash</option>
              <option value="BANK">Bank</option>
              <option value="MOBILE_MONEY">Mobile money</option>
            </select>
            <button type="submit" className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
              Filter
            </button>
            {filtered && (
              <Link href={`/?view=finance&range=${p.key}`} className="text-sm text-zinc-500 hover:underline">
                Clear
              </Link>
            )}
          </form>
          {d.transactions.length === 0 ? (
            <Empty>No transactions {filtered ? "match these filters" : "in this period"}.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="border-b border-zinc-200 dark:border-zinc-800">
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Ref no.</th>
                    <th className="px-4 py-2.5">Customer / supplier</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5">Method</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {d.transactions.map((t) => (
                    <tr key={t.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                      <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{formatDate(t.date)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <Link href={t.href} className="text-brand-700 hover:underline dark:text-brand-300">
                          {t.ref}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-800 dark:text-zinc-200">{t.party}</td>
                      <td className="max-w-[16rem] truncate px-4 py-2.5 text-zinc-600 dark:text-zinc-400" title={t.description}>
                        {t.description}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{t.type}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-zinc-900 dark:text-zinc-50">{formatCurrency(t.amount)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{t.method}</td>
                      <td className="px-4 py-2.5">
                        <Pill tone={t.status === "Reversed" ? "red" : "green"}>{t.status}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">Latest 15 entries from the books for this period.</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
