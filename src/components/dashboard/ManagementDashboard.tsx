// Dashboard C -- Manager / Owner: the whole company at a glance.
import Link from "next/link";
import type { CurrentUser } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { managementData } from "@/lib/dashboard/management";
import { periodOf, RANGES } from "@/lib/dashboard/finance";
import { formatCurrency, formatDate } from "@/lib/format";
import { Icon, serviceIcon } from "@/components/icons";
import Pipeline from "@/app/(app)/Pipeline";
import { AlertList, BarChart, ButtonLink, CHART, DashHeader, KpiCard, Panel, RangeSwitch, SearchBox } from "./kit";
import SortableTable from "./SortableTable";

export default async function ManagementDashboard({ me, tabs, range }: { me: CurrentUser; tabs: React.ReactNode; range?: string }) {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(me.grant, p);
  const withMoney = can("reports.financial") || can("finance.view");
  const p = periodOf(range);
  const d = await managementData(p, withMoney);
  const f = d.fin;
  const num = (n: number, red = false) => ({ v: n, className: red && n ? "font-semibold text-accent-600 dark:text-red-400" : "" });

  return (
    <div>
      <DashHeader title="Management overview" subtitle={`Welcome, ${me.name.split(" ")[0]} · company performance, ${p.label.toLowerCase()}`}>
        <RangeSwitch view="management" current={p.key} options={[...RANGES]} />
        <SearchBox action="/jobs" placeholder="Search jobs or customers" />
        {can("reports.financial") && <ButtonLink href="/finance/reports/profit-loss">Export report</ButtonLink>}
      </DashHeader>
      {tabs}

      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiCard icon="jobs" label="Total active jobs" value={d.kpi.activeJobs} href="/jobs?f=active" tone="navy" />
        <KpiCard icon="customers" label="Active customers" value={d.kpi.activeCustomers} href="/clients" tone="green" />
        {f ? (
          <>
            <KpiCard icon="receivable" label={`Revenue (${p.label.toLowerCase()})`} value={formatCurrency(f.totals.revenue)} href={can("reports.financial") ? "/finance/reports/profit-loss" : "/invoices"} tone="navy" />
            <KpiCard icon="expense" label="Expenses" value={formatCurrency(f.totals.expenses)} href={can("reports.financial") ? "/finance/reports/profit-loss" : "/expenses"} tone="red" />
            <KpiCard icon="hourglass" label="Outstanding receivables" value={formatCurrency(d.kpi.receivable)} href="/invoices?f=unpaid" tone="amber" />
            <KpiCard icon="cash" label="Net operating result" value={formatCurrency(f.totals.net)} href={can("reports.financial") ? "/finance/reports/profit-loss" : "/invoices"} tone={f.totals.net < 0 ? "red" : "green"} />
          </>
        ) : (
          <>
            <KpiCard icon="check" label={`Completed (${p.label.toLowerCase()})`} value={d.kpi.completedMonth} href="/jobs?f=all" tone="green" />
            <KpiCard icon="archive" label={`Closed (${p.label.toLowerCase()})`} value={d.kpi.closedMonth} href="/jobs?f=closed" tone="grey" />
          </>
        )}
      </div>
      {f && (
        <p className="mb-6 flex flex-wrap gap-x-6 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <Link href="/jobs?f=all" className="hover:underline">
            Completed jobs ({p.label.toLowerCase()}): <strong className="text-zinc-900 dark:text-zinc-50">{d.kpi.completedMonth}</strong>
          </Link>
          <Link href="/jobs?f=closed" className="hover:underline">
            Closed jobs: <strong className="text-zinc-900 dark:text-zinc-50">{d.kpi.closedMonth}</strong>
          </Link>
        </p>
      )}

      <Panel title="Company workflow" icon="activity" className="mb-6">
        <div className="p-4 [&_section]:mb-0 [&_section>div:first-child]:hidden">
          <Pipeline columns={d.pipeline} />
        </div>
      </Panel>


        <Panel title="Service performance" icon="summary" className="mb-6" action={{ href: "/overview", label: "Operations summary" }}>
          <SortableTable
            minWidth={820}
            empty="No work in hand."
            columns={[
              { label: "Service" },
              { label: "In progress", numeric: true },
              { label: "Overdue", numeric: true },
              { label: "Waiting", numeric: true },
              { label: "With Finance", numeric: true },
              { label: "To invoice", numeric: true },
              { label: "Completed", numeric: true },
              { label: "Closed", numeric: true },
            ]}
            rows={d.services.map((s) => ({
              key: s.id,
              cells: [
                {
                  v: s.name,
                  node: (
                    <Link href={`/jobs?f=all&svc=${s.id}`} className="flex items-center gap-2.5 font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                      <Icon name={serviceIcon(s.code || s.name)} className="h-[18px] w-[18px] text-brand-600 dark:text-brand-300" />
                      {s.name}
                    </Link>
                  ),
                },
                num(s.active),
                num(s.overdue, true),
                num(s.waiting),
                num(s.withFinance + s.toFinance),
                num(s.toInvoice),
                num(s.doneMonth),
                num(s.closedMonth),
              ],
            }))}
          />
        </Panel>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Panel title="Team" icon="team" className="xl:col-span-8">
          <SortableTable
            minWidth={760}
            columns={[
              { label: "Employee" },
              { label: "Assigned", numeric: true },
              { label: "In progress", numeric: true },
              { label: "Overdue", numeric: true },
              { label: "Completed", numeric: true },
              { label: "Open tasks", numeric: true },
              { label: "Last activity" },
            ]}
            rows={d.team.map((t) => ({
              key: t.id,
              cells: [
                {
                  v: t.name,
                  node: (
                    <Link href={`/jobs?f=active&who=${t.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {t.name}
                    </Link>
                  ),
                },
                num(t.assigned),
                num(t.inProgress),
                num(t.overdue, true),
                num(t.completed),
                num(t.tasks),
                { v: t.lastSeen ? t.lastSeen.getTime() : 0, node: <span className="text-zinc-500">{t.lastSeen ? formatDate(t.lastSeen) : "—"}</span> },
              ],
            }))}
          />
        </Panel>
        <div className="flex flex-col gap-6 xl:col-span-4">
        <Panel title="Management alerts" icon="alert" >
          <AlertList
            items={[
              { tone: "red", text: "Overdue operational jobs", href: "/jobs?f=overdue", count: d.alerts.overdueJobs },
              { tone: "red", text: "Jobs returned by Finance", href: "/jobs?f=tofinance", count: d.alerts.returned },
              { tone: "amber", text: "Jobs without an assigned officer", href: "/jobs?f=unassigned", count: d.alerts.unassigned },
              ...(f
                ? [
                    { tone: "red" as const, text: "Overdue customer invoices", href: "/invoices?f=overdue", count: d.alerts.overdueInvoices },
                    { tone: "amber" as const, text: "Jobs waiting in Finance over 3 days", href: "/finance/handover", count: f.staleFinance },
                    { tone: "amber" as const, text: "Supplier bills not fully paid", href: "/finance/bills", count: f.billsOpen },
                    { tone: "violet" as const, text: "Expense requests not yet approved", href: "/expense-requests", count: f.toApprove },
                  ]
                : []),
            ]}
          />
        </Panel>
        {f && (
          <Panel title="Financial performance" icon="finance">
            <div className="p-4">
              <BarChart height={170} labels={f.monthly.map((m) => m.label)} series={[{ name: "Revenue", color: CHART.navy, values: f.monthly.map((m) => m.revenue) }, { name: "Expenses", color: CHART.red, values: f.monthly.map((m) => m.expenses) }]} />
              <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
                {[
                  ["Revenue", f.totals.revenue, "/finance/reports/profit-loss"],
                  ["Expenses", f.totals.expenses, "/finance/reports/profit-loss"],
                  ["Net result", f.totals.net, "/finance/reports/profit-loss"],
                  ["Payments received", f.received, `/finance/payments?range=${p.key}`],
                  ["Owed by customers", d.kpi.receivable, "/invoices?f=unpaid"],
                  ["Owed to suppliers", f.payables, "/finance/bills"],
                ].map(([label, value, href]) => (
                  <div key={label as string}>
                    <dt className="text-xs text-zinc-500">{label as string}</dt>
                    <dd>
                      <Link href={can("reports.financial") || !(href as string).startsWith("/finance/reports") ? (href as string) : "/invoices"} className={`font-semibold tabular-nums hover:underline ${label === "Net result" && (value as number) < 0 ? "text-accent-600 dark:text-red-400" : "text-zinc-900 dark:text-zinc-50"}`}>
                        {formatCurrency(value as number)}
                      </Link>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </Panel>
        )}
        </div>
      </div>
    </div>
  );
}
