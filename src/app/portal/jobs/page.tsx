import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { customerStep, JOB_STATUS_TEXT } from "@/lib/portal";

export default async function PortalJobs() {
  const me = await requireCustomer();
  const jobs = await prisma.job.findMany({
    where: { clientId: me.clientId, status: { not: "CANCELLED" } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, jobNumber: true, status: true, createdAt: true, dueDate: true, service: { select: { name: true } }, stages: { select: { status: true, name: true, position: true }, orderBy: { position: "asc" } } },
  });
  return (
    <div>
      <PageHeader title="Jobs" description="The work Portsimex is doing for you, step by step." />
      {jobs.length === 0 ? (
        <EmptyState message="No jobs yet." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">Job</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Service</th>
                <th className="px-4 py-3 font-medium">Now</th>
                <th className="hidden sm:table-cell px-4 py-3 font-medium">Progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {jobs.map((j) => {
                const done = j.stages.filter((s) => s.status === "DONE" || s.status === "SKIPPED").length;
                const pct = j.stages.length ? Math.round((done / j.stages.length) * 100) : j.status === "COMPLETED" || j.status === "CLOSED" ? 100 : 0;
                const current = j.stages.find((s) => s.status !== "DONE" && s.status !== "SKIPPED" && customerStep(s.name));
                return (
                  <tr key={j.id}>
                    <td className="px-4 py-3">
                      <Link href={`/portal/jobs/${j.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                        {j.jobNumber}
                      </Link>
                      <span className="block text-xs text-zinc-500">since {formatDate(j.createdAt)}</span>
                      <span className="block text-xs text-zinc-500 sm:hidden">{j.service.name} · {pct}% done</span>
                    </td>
                    <td className="hidden sm:table-cell px-4 py-3 text-zinc-700 dark:text-zinc-300">{j.service.name}</td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{j.status === "OPEN" || j.status === "IN_PROGRESS" || j.status === "WAITING" ? (current?.name ?? JOB_STATUS_TEXT[j.status]) : JOB_STATUS_TEXT[j.status]}</td>
                    <td className="hidden sm:table-cell px-4 py-3">
                      <div className="h-2 w-32 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress">
                        <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-zinc-500">{pct}%</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
