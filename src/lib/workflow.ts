// Replacing a job's procedure (stages, document checklist, checklist tasks)
// -- used when the Airport / Seaport route or the ministry route is chosen,
// whether on the job page or straight from the guided "New work" form.
import type { Prisma } from "@/generated/prisma/client";
import type { DocumentTemplate } from "@/lib/service-templates";
import { parseTasks } from "@/lib/service-templates";
import { FREIGHT_MODES, freightProcedure, type FreightKind, type FreightMode } from "@/lib/freight-procedures";
import { detailsOf } from "@/lib/jobs";

type WorkflowJob = {
  id: string;
  stages: { status: string }[];
  documents: { id: string; name: string; required: boolean; isOutput: boolean; received: boolean; waived: boolean; fileUrl: string | null }[];
};

// Replaces a job's stages (restarting at the first) and document checklist.
// Documents already received, waived or uploaded are always kept; any of
// those the new checklist doesn't list stop blocking completion.
export async function replaceWorkflow(tx: Prisma.TransactionClient, job: WorkflowJob, stages: { name: string; requiresDocuments?: boolean }[], documents: DocumentTemplate[], now: Date) {
  const key = (n: string) => n.trim().toLowerCase();
  const newDocNames = new Set(documents.map((d) => key(d.name)));
  await tx.jobStage.deleteMany({ where: { jobId: job.id } });
  await tx.jobStage.createMany({
    data: stages.map((st, i) => ({
      jobId: job.id,
      position: i,
      name: st.name,
      requiresDocuments: st.requiresDocuments ?? false,
      status: i === 0 ? "IN_PROGRESS" : "PENDING",
      startedAt: i === 0 ? now : null,
    })),
  });
  for (const d of job.documents) {
    const kept = d.received || d.waived || !!d.fileUrl;
    const inNew = newDocNames.has(key(d.name));
    if (!kept && !inNew) await tx.jobDocument.delete({ where: { id: d.id } });
    else if (kept && !inNew && (d.required || d.isOutput)) await tx.jobDocument.update({ where: { id: d.id }, data: { required: false, isOutput: false } });
  }
  for (const d of documents) {
    const existing = job.documents.find((x) => key(x.name) === key(d.name));
    if (existing) await tx.jobDocument.update({ where: { id: existing.id }, data: { required: d.required, isOutput: d.isOutput ?? false } });
    else await tx.jobDocument.create({ data: { jobId: job.id, name: d.name, required: d.required, isOutput: d.isOutput ?? false } });
  }
}


type RouteJob = WorkflowJob & {
  details: unknown;
  responsibleId: string | null;
  priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  service: { tasks: unknown };
  tasks: { id: string; title: string; status: string; notes: string | null }[];
};

// Gives a freight job the standard Airport or Seaport procedure. Open
// checklist items from the generic template or the other route are
// replaced; anything already worked on is kept.
export async function applyFreightRoute(tx: Prisma.TransactionClient, job: RouteJob, kind: FreightKind, mode: FreightMode, now: Date) {
  const proc = freightProcedure(kind, mode);
  const key = (n: string) => n.trim().toLowerCase();
  const replaceableTasks = new Set([...parseTasks(job.service.tasks), ...FREIGHT_MODES.flatMap((m) => freightProcedure(kind, m).tasks)].map((t) => key(t.title)));
  await replaceWorkflow(tx, job, proc.stages, proc.documents, now);
  const stale = job.tasks.filter((t) => t.status === "TODO" && !t.notes && replaceableTasks.has(key(t.title)));
  if (stale.length) await tx.jobTask.deleteMany({ where: { id: { in: stale.map((t) => t.id) } } });
  const remaining = new Set(job.tasks.filter((t) => !stale.includes(t)).map((t) => key(t.title)));
  const toCreate = proc.tasks.filter((t) => !remaining.has(key(t.title)));
  if (toCreate.length) {
    await tx.jobTask.createMany({
      data: toCreate.map((t) => ({
        jobId: job.id,
        title: t.title,
        assigneeId: job.responsibleId,
        priority: job.priority,
        dueDate: t.dueOffsetDays !== undefined ? new Date(now.getTime() + t.dueOffsetDays * 86_400_000) : null,
      })),
    });
  }
  await tx.job.update({ where: { id: job.id }, data: { details: { ...detailsOf(job.details), mode } as Prisma.InputJsonValue } });
  return proc;
}
