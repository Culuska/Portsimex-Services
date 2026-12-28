import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { jobScopeWhere, requirePermission } from "@/lib/session";
import { hasPermission } from "@/lib/permission-catalog";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { detailsOf } from "@/lib/jobs";
import { DIRECTION_SERVICES, dgPending, keyDateOf, routeOf, type Direction } from "@/lib/shipment-direction";
import { FREIGHT_MODE_ICONS, FREIGHT_MODE_LABELS, jobFreightMode } from "@/lib/freight-procedures";
import type { Prisma } from "@/generated/prisma/client";

const TEXT = {
  IMPORT: { title: "Import", noun: "import", dateLabel: "ETA", soon: "Arriving this week", newCode: "IMPORT", empty: "No import shipments here." },
  EXPORT: { title: "Export", noun: "export", dateLabel: "Cargo ready", soon: "Ready this week", newCode: "EXPORT", empty: "No export shipments here." },
};
const TABS = [
  { key: "active", label: "Active", where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } } },
  { key: "finance", label: "Done -- with Finance", where: { status: "COMPLETED" } },
  { key: "closed", label: "Closed", where: { status: { in: ["CLOSED", "CANCELLED"] } } },
  { key: "all", label: "All", where: {} },
] as const;

/** One direction's shipments: never mixed with the other direction. */
export async function ShipmentBoard({ direction, searchParams }: { direction: Direction; searchParams: { tab?: string; mode?: string } }) {
  const me = await requirePermission("jobs.view");
  const t = TEXT[direction];
  const tab = TABS.find((x) => x.key === searchParams.tab) ?? TABS[0];
  const mode = searchParams.mode === "SEA" || searchParams.mode === "AIR" ? searchParams.mode : null;
  const base: Prisma.JobWhereInput = { AND: [jobScopeWhere(me), { service: { code: { in: DIRECTION_SERVICES[direction] } } }] };

  const [jobs, counts] = await Promise.all([
    prisma.job.findMany({
      where: { AND: [base, tab.where as Prisma.JobWhereInput] },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        id: true,
        jobNumber: true,
        status: true,
        details: true,
        dueDate: true,
        client: { select: { name: true } },
        service: { select: { name: true } },
        responsible: { select: { name: true } },
        stages: { where: { status: { not: "DONE" } }, orderBy: { position: "asc" }, take: 1, select: { name: true } },
      },
    }),
    Promise.all(TABS.map((x) => prisma.job.count({ where: { AND: [base, x.where as Prisma.JobWhereInput] } }))),
  ]);
  const rows = jobs
    .map((j) => ({ j, d: detailsOf(j.details) as Record<string, unknown> }))
    .filter(({ d }) => !mode || jobFreightMode(d) === mode);
  const active = tab.key === "active" ? rows : [];
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const week = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  const soon = active.filter(({ d }) => {
    const k = keyDateOf(direction, d);
    return k !== null && k >= today && k <= week;
  }).length;
  const dg = rows.filter(({ d }) => dgPending(d)).length;
  const link = (q: { tab?: string; mode?: string | null }) => {
    const p = new URLSearchParams();
    const tb = q.tab ?? tab.key;
    if (tb !== "active") p.set("tab", tb);
    const m = q.mode === undefined ? mode : q.mode;
    if (m) p.set("mode", m);
    const s = p.toString();
    return `/${t.noun}${s ? `?${s}` : ""}`;
  };

  return (
    <div>
      <PageHeader
        title={t.title}
        description={direction === "IMPORT" ? "Cargo coming into Somalia: imports, freight forwarding, import transport and customs clearance." : "Cargo leaving Somalia: exports and export transport."}
        action={hasPermission(me.grant, "requests.manage") ? <ButtonLink href={`/work/new?service=${t.newCode}`}>+ New {t.noun}</ButtonLink> : undefined}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Active" value={String(counts[0])} />
        <StatCard label={t.soon} value={tab.key === "active" ? String(soon) : "—"} hint={tab.key === "active" ? undefined : "on the Active tab"} />
        <StatCard label="Dangerous goods to review" value={String(dg)} />
        <StatCard label="With Finance" value={String(counts[1])} />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((x, i) => (
          <Link
            key={x.key}
            href={link({ tab: x.key })}
            className={`rounded-full border px-3 py-1 text-sm ${x.key === tab.key ? "border-brand-600 bg-brand-600 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
          >
            {x.label} <span className="opacity-75">({counts[i]})</span>
          </Link>
        ))}
        <span className="mx-1 h-5 w-px bg-zinc-300 dark:bg-zinc-700" aria-hidden />
        {([null, "SEA", "AIR"] as const).map((m) => (
          <Link
            key={m ?? "any"}
            href={link({ mode: m })}
            className={`rounded-full border px-3 py-1 text-sm ${m === mode ? "border-zinc-800 bg-zinc-800 text-white dark:border-zinc-200 dark:bg-zinc-200 dark:text-zinc-900" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
          >
            {m ? `${FREIGHT_MODE_ICONS[m]} ${FREIGHT_MODE_LABELS[m]}` : "Sea and air"}
          </Link>
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyState message={t.empty} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto p-0 md:block">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                <tr>
                  <th className="px-4 py-3 font-medium">Job</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Route</th>
                  <th className="px-4 py-3 font-medium">{t.dateLabel}</th>
                  <th className="px-4 py-3 font-medium">Now</th>
                  <th className="px-4 py-3 font-medium">Officer</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {rows.map(({ j, d }) => {
                  const m = jobFreightMode(d);
                  const k = keyDateOf(direction, d);
                  return (
                    <tr key={j.id}>
                      <td className="px-4 py-3">
                        <Link href={`/jobs/${j.id}`} className="font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                          {j.jobNumber}
                        </Link>
                        <span className="block text-xs text-zinc-500">
                          {m ? `${FREIGHT_MODE_ICONS[m]} ${FREIGHT_MODE_LABELS[m]} · ` : ""}
                          {j.service.name}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-700 dark:text-zinc-300">{j.client.name}</td>
                      <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                        {routeOf(direction, d)}
                        {dgPending(d) && <span className="mt-0.5 block text-xs font-medium text-red-700 dark:text-red-400">⚠ Dangerous goods -- review needed</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-400">{k ? formatDate(new Date(`${k}T00:00:00Z`)) : "—"}</td>
                      <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{j.stages[0]?.name ?? (j.status === "COMPLETED" ? "Finished" : "—")}</td>
                      <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{j.responsible?.name ?? "—"}</td>
                      <td className="px-4 py-3">
                        <Badge status={j.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          {/* Phones: one card per shipment */}
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map(({ j, d }) => {
              const m = jobFreightMode(d);
              const k = keyDateOf(direction, d);
              return (
                <li key={j.id}>
                  <Link href={`/jobs/${j.id}`} className="block rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{j.jobNumber}</span>
                      <Badge status={j.status} />
                    </div>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300">{j.client.name}</p>
                    <p className="text-sm text-zinc-500">
                      {m ? `${FREIGHT_MODE_ICONS[m]} ` : ""}
                      {routeOf(direction, d)}
                      {k ? ` · ${t.dateLabel} ${formatDate(new Date(`${k}T00:00:00Z`))}` : ""}
                    </p>
                    {dgPending(d) && <p className="mt-1 text-xs font-medium text-red-700">⚠ Dangerous goods -- review needed</p>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
