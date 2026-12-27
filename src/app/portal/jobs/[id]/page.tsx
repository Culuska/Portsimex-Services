import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireCustomer } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { customerStep, JOB_STATUS_TEXT } from "@/lib/portal";

export default async function PortalJob({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireCustomer();
  const { id } = await params;
  // Only this customer's own job -- and only its steps and official documents.
  const job = await prisma.job.findFirst({
    where: { id, clientId: me.clientId, status: { not: "CANCELLED" } },
    select: {
      jobNumber: true,
      status: true,
      createdAt: true,
      completedAt: true,
      service: { select: { name: true } },
      stages: { orderBy: { position: "asc" }, select: { id: true, name: true, status: true, completedAt: true } },
      documents: { where: { isOutput: true, received: true, fileUrl: { not: null } }, select: { id: true, name: true, receivedAt: true } },
    },
  });
  if (!job) notFound();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={job.jobNumber} description={`${job.service.name} · ${JOB_STATUS_TEXT[job.status]}${job.completedAt ? ` on ${formatDate(job.completedAt)}` : ""}`} />
      <Card className="mb-6">
        <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Steps</h2>
        {job.stages.length === 0 ? (
          <p className="text-sm text-zinc-500">The steps appear once the job starts.</p>
        ) : (
          <ol className="flex flex-col gap-2 text-sm">
            {job.stages.filter((s) => customerStep(s.name)).map((s) => {
              const done = s.status === "DONE" || s.status === "SKIPPED";
              return (
                <li key={s.id} className="flex gap-2">
                  <span className={done ? "text-emerald-600" : "text-zinc-300 dark:text-zinc-700"}>{done ? "✓" : "○"}</span>
                  <span className={done ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"}>
                    {s.name}
                    {s.completedAt && done && <span className="ml-2 text-xs text-zinc-500">{formatDate(s.completedAt)}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold text-zinc-900 dark:text-zinc-50">Documents for you</h2>
        {job.documents.length === 0 ? (
          <p className="text-sm text-zinc-500">Official documents (certificate, delivery note…) appear here when they are ready.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {job.documents.map((d) => (
              <li key={d.id} className="flex justify-between gap-2">
                <a href={`/files/job-document/${d.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline dark:text-brand-300">
                  {d.name}
                </a>
                <span className="text-xs text-zinc-500">{formatDate(d.receivedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
