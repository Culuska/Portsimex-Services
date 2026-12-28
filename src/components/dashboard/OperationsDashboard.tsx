// Dashboard A -- Operations: the day's operational picture for the jobs this
// person may see.
import Link from "next/link";
import type { CurrentUser } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { operationsData } from "@/lib/dashboard/operations";
import { myWork } from "@/lib/dashboard/my-work";
import { formatDate } from "@/lib/format";
import { Icon, serviceIcon } from "@/components/icons";
import { AlertList, ButtonLink, DashHeader, Empty, KpiCard, Panel, SearchBox } from "./kit";
import SortableTable from "./SortableTable";
import WorkTable from "./WorkTable";

function when(d: Date, today: Date) {
  return d >= today ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : formatDate(d);
}
function dot(action: string) {
  if (/COMPLETE|APPROVED|ACCEPT|PAID|CLOSE|VERIFIED/.test(action)) return "bg-emerald-500";
  if (/RETURN|REJECT|CANCEL|OVERDUE/.test(action)) return "bg-accent-600";
  if (/SUBMIT|SENT|REQUEST|WAIT/.test(action)) return "bg-amber-500";
  return "bg-brand-600";
}

export default async function OperationsDashboard({ me, tabs }: { me: CurrentUser; tabs: React.ReactNode }) {
  const [d, work] = await Promise.all([operationsData(me), myWork(me)]);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(me.grant, p);
  const k = d.kpi;
  return (
    <div>
      <DashHeader title="Operations overview" subtitle={`Welcome, ${me.name.split(" ")[0]} · ${formatDate(new Date())}`}>
        <SearchBox action="/jobs" placeholder="Search jobs or customers" />
        {can("requests.manage") && (
          <ButtonLink href="/work/new" primary>
            + New work
          </ButtonLink>
        )}
      </DashHeader>
      {tabs}

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiCard icon="jobs" label="Jobs in progress" value={k.inProgress} href="/jobs?f=active" linkLabel="View jobs" tone="navy" />
        {k.newRequests !== null && <KpiCard icon="inbox" label="New requests" value={k.newRequests} href="/service-requests?f=approval" linkLabel="View requests" tone="green" />}
        <KpiCard icon="userx" label="Unassigned jobs" value={k.unassigned} href="/jobs?f=unassigned" linkLabel="Assign now" tone="amber" />
        <KpiCard icon="alert" label="Overdue jobs" value={k.overdue} href="/jobs?f=overdue" linkLabel="View overdue" tone="red" />
        <KpiCard icon="check" label="Ready for Finance" value={k.toFinance} href="/jobs?f=tofinance" linkLabel="View jobs" tone="green" />
        <KpiCard icon="approval" label="Pending approvals" value={k.approvals} href="/expense-requests" linkLabel="Review" tone="violet" />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Panel title="Jobs by service" icon="summary" className="xl:col-span-7" right={<span className="text-xs text-zinc-500">Completed: this month</span>}>
          <SortableTable
            minWidth={520}
            empty="No jobs in hand."
            columns={[{ label: "Service" }, { label: "In progress", numeric: true }, { label: "Overdue", numeric: true }, { label: "Waiting", numeric: true }, { label: "Completed", numeric: true }]}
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
                { v: s.active },
                { v: s.overdue, className: s.overdue ? "font-semibold text-accent-600 dark:text-red-400" : "" },
                { v: s.waiting, className: s.waiting ? "text-amber-700 dark:text-amber-400" : "" },
                { v: s.doneMonth, className: s.doneMonth ? "text-emerald-700 dark:text-emerald-400" : "" },
              ],
            }))}
          />
        </Panel>
        <Panel title="My work today" icon="mywork" className="xl:col-span-5" action={{ href: "/my-work", label: "View all" }}>
          <WorkTable items={work} limit={6} compact />
        </Panel>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Panel title="Recent activity" icon="activity" className="xl:col-span-7" action={can("audit.view") ? { href: "/audit", label: "View all" } : undefined}>
          {d.activity.length === 0 ? (
            <Empty>No activity yet.</Empty>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {d.activity.map((a) => {
                const body = (
                  <span className="flex items-start gap-3">
                    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot(a.action)}`} aria-hidden />
                    <span className="min-w-0 flex-1 text-sm text-zinc-800 dark:text-zinc-200">
                      {a.message}
                      <span className="block text-xs text-zinc-500">by {a.actor?.name ?? a.actorName ?? "the system"}</span>
                    </span>
                    <span className="whitespace-nowrap text-xs text-zinc-500">{when(a.createdAt, d.today)}</span>
                  </span>
                );
                return (
                  <li key={a.id} className="px-4 py-2.5">
                    {a.jobId ? (
                      <Link href={`/jobs/${a.jobId}`} className="block hover:opacity-80">
                        {body}
                      </Link>
                    ) : (
                      body
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
        <Panel title="Operational alerts" icon="alert" className="xl:col-span-5">
          <AlertList
            items={[
              { tone: "red", text: "Overdue jobs", href: "/jobs?f=overdue", count: d.alerts.overdue },
              { tone: "amber", text: "Jobs due today", href: "/jobs?f=today", count: d.alerts.dueToday },
              { tone: "amber", text: "Jobs without an assigned officer", href: "/jobs?f=unassigned", count: d.alerts.unassigned },
              { tone: "violet", text: "Waiting for your approval", href: "/expense-requests", count: d.alerts.approvals },
              { tone: "amber", text: "Completed but not sent to Finance", href: "/jobs?f=tofinance", count: d.alerts.toFinance },
              { tone: "amber", text: "Jobs missing required documents", href: "/jobs?f=active", count: d.alerts.missingDocs },
            ]}
          />
        </Panel>
      </div>

      {d.alerts.overdue > 0 && (
        <Link href="/jobs?f=overdue" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          <span className="flex items-center gap-2">
            <Icon name="alert" className="h-5 w-5" />
            {d.alerts.overdue} overdue job{d.alerts.overdue === 1 ? "" : "s"} need{d.alerts.overdue === 1 ? "s" : ""} attention
          </span>
          <span>View details →</span>
        </Link>
      )}
    </div>
  );
}
