import { jobScopeWhere, requirePermission } from "@/lib/session";
import Link from "next/link";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { missingRequiredDocuments, slaState } from "@/lib/job-rules";
import { detailsOf, jobFinanceSelect, journeyFactsOf } from "@/lib/jobs";
import { OPERATION_QUEUES, operationQueues, type OperationQueue } from "@/lib/freight-procedures";
import { jobNextAction, jobStep, readyToClose, type StepKey } from "@/lib/journey";
import { SERVICE_CATEGORIES, SERVICE_CATEGORY_LABELS, type ServiceCategory } from "@/lib/service-templates";
import { Badge, ButtonLink, EmptyState, PageHeader } from "@/components/ui";
import { AutoSubmitCheckbox, AutoSubmitSelect } from "@/components/AutoSubmit";

function dayBounds(offsetDays = 0) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + offsetDays);
  const end = new Date(start.getTime() + 86_400_000);
  return { start, end };
}

const STEP_LABEL: Record<StepKey, string> = {
  request: "Request",
  approval: "Approval",
  operations: "Operations",
  finance: "Finance review",
  billing: "Billing",
  payment: "Payment",
  closed: "Closed",
};
const STEP_STYLE: Record<StepKey, string> = {
  request: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  approval: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  operations: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300",
  finance: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  billing: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  payment: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300",
  closed: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

const ACTIVE: Prisma.EnumJobStatusFilter = { in: ["OPEN", "IN_PROGRESS", "WAITING"] };

function statusFilter(key: string): Prisma.JobWhereInput {
  const today = dayBounds();
  switch (key) {
    case "today":
      return { status: ACTIVE, dueDate: { gte: today.start, lt: today.end } };
    case "overdue":
      return { status: ACTIVE, dueDate: { lt: today.start } };
    case "waiting":
      return { status: "WAITING" };
    // Not tabs: opened from the dashboards.
    case "unassigned":
      return { status: ACTIVE, responsibleId: null };
    case "tofinance":
      return { status: "COMPLETED", financeStatus: { in: ["NOT_SUBMITTED", "RETURNED"] } };
    case "withfinance":
      return { status: "COMPLETED", financeStatus: { in: ["PENDING_REVIEW", "UNDER_REVIEW", "AMENDMENT_REQUESTED"] } };
    case "completed":
    case "billing":
    case "payment":
    case "closing":
      return { status: "COMPLETED" };
    case "closed":
      return { status: "CLOSED" };
    case "cancelled":
      return { status: "CANCELLED" };
    case "all":
    case "archived":
      return {};
    default:
      return { status: ACTIVE };
  }
}

// Tabs, grouped by what people are looking for: the work in hand, the
// money side, and the archive.
const FILTER_GROUPS = [
  [
    ["active", "Active"],
    ["today", "Due today"],
    ["overdue", "Overdue"],
    ["waiting", "Waiting"],
  ],
  [
    ["billing", "To invoice"],
    ["payment", "Awaiting payment"],
    ["closing", "Ready to close"],
  ],
  [
    ["closed", "Closed"],
    ["cancelled", "Cancelled"],
    ["all", "All"],
    ["archived", "Archived"],
  ],
] as const;
const COUNTED = ["active", "today", "overdue", "waiting"] as const;
// Lists opened from the dashboards (no tab of their own).
const EXTRA_LISTS: Record<string, string> = { unassigned: "Not assigned", tofinance: "Done, not sent to Finance", withfinance: "With Finance" };

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ f?: string; cat?: string; mine?: string; q?: string; op?: string; who?: string; svc?: string }> }) {
  const me = await requirePermission("jobs.view");
  const session = { user: me };
  const { f = "active", cat, mine, q, op, who, svc } = await searchParams;
  const queue = op && op in OPERATION_QUEUES ? (op as OperationQueue) : undefined;
  const category = SERVICE_CATEGORIES.includes(cat as ServiceCategory) ? (cat as ServiceCategory) : undefined;

  const where: Prisma.JobWhereInput = {
    ...jobScopeWhere(me),
    ...statusFilter(f),
    archivedAt: f === "archived" ? { not: null } : null,
    ...(category ? { service: { category } } : {}),
    ...(svc ? { serviceId: svc } : {}),
    ...(mine ? { responsibleId: session.user.id } : who ? { responsibleId: who } : {}),
    ...(q ? { OR: [{ jobNumber: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }, { client: { name: { contains: q, mode: "insensitive" } } }] } : {}),
  };
  const jobs = await prisma.job.findMany({
    where,
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: 300,
    include: { client: true, service: true, responsible: true, stages: true, documents: true, ...jobFinanceSelect },
  });
  const counts = Object.fromEntries(
    await Promise.all(COUNTED.map(async (k) => [k, await prisma.job.count({ where: { ...jobScopeWhere(me), ...statusFilter(k), archivedAt: null } })] as const)),
  ) as Record<(typeof COUNTED)[number], number>;
  // Where each job is on the request -> ... -> closed journey; the finance
  // filters (to invoice / awaiting payment / ready to close) come from it.
  const rows = jobs
    .map((j) => {
      const facts = journeyFactsOf(j);
      return { j, facts, step: jobStep(facts), next: jobNextAction(facts) };
    })
    .filter((r) =>
      f === "billing" ? r.step === "billing" : f === "payment" ? r.step === "payment" : f === "closing" ? readyToClose(r.facts) : true,
    )
    .filter(
      (r) =>
        !queue ||
        operationQueues({
          serviceCode: r.j.service.code,
          category: r.j.service.category,
          details: detailsOf(r.j.details),
          currentStage: r.j.stages.find((st) => st.status === "IN_PROGRESS")?.name ?? null,
        }).includes(queue),
    );

  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { f, cat, mine, q, op: queue, who, svc, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/jobs?${p.toString()}`;
  };
  const tab = (active: boolean) =>
    `flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
      active
        ? "border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300"
        : "border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-800 dark:hover:text-zinc-200"
    }`;
  const field =
    "h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200";
  const filtered = !!(q || queue || category || mine);
  const th = "px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500";

  return (
    <div>
      <PageHeader
        title="Jobs"
        description="All work for customers, from request to payment."
        action={<ButtonLink href="/service-requests/new">+ New service request</ButtonLink>}
      />

      {(EXTRA_LISTS[f] || who || svc) && (
        <p className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-900 dark:bg-brand-950/40 dark:text-brand-200">
          Showing: {[EXTRA_LISTS[f], who ? `jobs of ${(await prisma.user.findUnique({ where: { id: who }, select: { name: true } }))?.name ?? "one person"}` : null, svc ? (await prisma.serviceDefinition.findUnique({ where: { id: svc }, select: { name: true } }))?.name : null].filter(Boolean).join(" · ")}
          <Link href="/jobs" className="ml-auto font-medium underline">
            Show all jobs
          </Link>
        </p>
      )}
      <nav className="mb-4 flex overflow-x-auto border-b border-zinc-200 dark:border-zinc-800" aria-label="Job lists">
        {FILTER_GROUPS.map((group, gi) => (
          <div key={gi} className={`flex ${gi > 0 ? "ml-2 border-l border-zinc-200 pl-2 dark:border-zinc-800" : ""}`}>
            {group.map(([key, label]) => {
              const n = (counts as Record<string, number | undefined>)[key];
              return (
                <Link key={key} href={qs({ f: key })} className={tab(f === key)} aria-current={f === key ? "page" : undefined}>
                  {label}
                  {n !== undefined && n > 0 && (
                    <span
                      className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                        key === "overdue"
                          ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                          : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      {n}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <form action="/jobs" className="mb-4 flex flex-wrap items-center gap-2">
        <input type="hidden" name="f" value={f} />
        <div className="relative min-w-0 flex-1 basis-56">
          <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400">
            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input name="q" defaultValue={q} placeholder="Search job number, title or customer" aria-label="Search jobs" className={`${field} w-full pl-9`} />
        </div>
        <AutoSubmitSelect name="op" defaultValue={queue ?? ""} aria-label="Operation" className={field}>
          <option value="">All operations</option>
          {(Object.keys(OPERATION_QUEUES) as OperationQueue[]).map((k) => (
            <option key={k} value={k}>{OPERATION_QUEUES[k]}</option>
          ))}
        </AutoSubmitSelect>
        <AutoSubmitSelect name="cat" defaultValue={category ?? ""} aria-label="Service type" className={field}>
          <option value="">All services</option>
          {SERVICE_CATEGORIES.filter((c) => c !== "OTHER").map((c) => (
            <option key={c} value={c}>{SERVICE_CATEGORY_LABELS[c]}</option>
          ))}
        </AutoSubmitSelect>
        <label className={`${field} flex cursor-pointer items-center gap-2`}>
          <AutoSubmitCheckbox name="mine" value="1" defaultChecked={!!mine} className="h-4 w-4 accent-brand-600" />
          My jobs
        </label>
        <button type="submit" className="h-9 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300">
          Search
        </button>
        {filtered && (
          <Link href={qs({ q: undefined, op: undefined, cat: undefined, mine: undefined })} className="h-9 px-2 text-sm leading-9 text-zinc-500 hover:text-zinc-800 hover:underline dark:hover:text-zinc-200">
            Clear filters
          </Link>
        )}
      </form>

      <p className="mb-2 text-xs text-zinc-500">
        {rows.length === 1 ? "1 job" : `${rows.length} jobs`}
        {rows.length >= 300 ? " (showing the first 300)" : ""}
      </p>

      {rows.length === 0 ? (
        <EmptyState message={filtered ? "No jobs match these filters. Try Clear filters." : "No jobs in this list."} />
      ) : (
        <>
        {/* Phones: one card per job. */}
        <ul className="flex flex-col gap-2 md:hidden">
          {rows.map(({ j, step, next }) => {
            const docsMissing = j.status === "CANCELLED" ? 0 : missingRequiredDocuments(j.documents).length;
            const sla = slaState(j);
            return (
              <li key={j.id} className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/jobs/${j.id}`} className="font-semibold text-brand-700 hover:underline dark:text-brand-300">{j.jobNumber}</Link>
                    <p className="truncate text-xs text-zinc-500">{j.client.name} · {j.service.name}</p>
                  </div>
                  <Badge status={j.status} />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                  <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STEP_STYLE[step]}`}>{STEP_LABEL[step]}</span>
                  {next ? <Link href={`/jobs/${j.id}${next.href ?? ""}`} className="hover:underline">{next.label} →</Link> : <span>{j.status === "CANCELLED" ? "Cancelled" : "Done"}</span>}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                  <span>{j.responsible?.name ?? "Not assigned"}</span>
                  {j.dueDate && <span className="tabular-nums">Due {formatDate(j.dueDate)}</span>}
                  {sla !== "NO_SLA" && sla !== "ON_TRACK" && <Badge status={sla} />}
                  {docsMissing > 0 && <span className="font-medium text-red-700 dark:text-red-400">{docsMissing === 1 ? "1 document missing" : `${docsMissing} documents missing`}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="hidden overflow-x-auto rounded-lg border border-zinc-200 bg-white md:block dark:border-zinc-800 dark:bg-zinc-950">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60">
              <tr>
                <th className={th}>Job</th>
                <th className={th}>Customer</th>
                <th className={th}>Stage · next step</th>
                <th className={th}>Responsible</th>
                <th className={th}>Due</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map(({ j, step, next }) => {
                const docsMissing = j.status === "CANCELLED" ? 0 : missingRequiredDocuments(j.documents).length;
                const sla = slaState(j);
                const late = sla === "OVERDUE" || sla === "COMPLETED_LATE";
                return (
                  <tr key={j.id} className="align-top transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                    <td className="px-4 py-3">
                      <Link href={`/jobs/${j.id}`} className="whitespace-nowrap font-semibold text-brand-700 hover:underline dark:text-brand-300">
                        {j.jobNumber}
                      </Link>
                      <p className="mt-0.5 max-w-[260px] truncate text-xs text-zinc-500" title={j.service.name}>{j.service.name}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-zinc-800 dark:text-zinc-200">{j.client.name}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${STEP_STYLE[step]}`}>
                        {STEP_LABEL[step]}
                      </span>
                      <div className="mt-1 max-w-[280px] text-xs text-zinc-600 dark:text-zinc-400">
                        {next ? (
                          <Link href={`/jobs/${j.id}${next.href ?? ""}`} className="hover:text-brand-700 hover:underline dark:hover:text-brand-300">
                            {next.label} →
                          </Link>
                        ) : (
                          <span>{j.status === "CANCELLED" ? "Cancelled" : "Done"}</span>
                        )}
                      </div>
                      {docsMissing > 0 && (
                        <p className="mt-1 flex items-center gap-1 whitespace-nowrap text-[11px] font-medium text-red-700 dark:text-red-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-red-600" aria-hidden />
                          {docsMissing === 1 ? "1 document missing" : `${docsMissing} documents missing`}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {j.responsible ? (
                        <span className="flex items-center gap-2 whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-100 text-[11px] font-semibold text-brand-800 dark:bg-brand-900/50 dark:text-brand-200" aria-hidden>
                            {initials(j.responsible.name)}
                          </span>
                          {j.responsible.name}
                        </span>
                      ) : (
                        <span className="text-xs text-zinc-400">Not assigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className={`whitespace-nowrap tabular-nums ${late ? "font-medium text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}`}>
                        {j.dueDate ? formatDate(j.dueDate) : "—"}
                      </p>
                      {sla !== "NO_SLA" && sla !== "ON_TRACK" && (
                        <div className="mt-1">
                          <Badge status={sla} />
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={j.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
